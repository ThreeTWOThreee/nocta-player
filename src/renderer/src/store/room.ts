import { create } from 'zustand'
import { newMessageId, ROOM_QUEUE_MAX, type RoomMember, type RoomOptions, type RoomState } from '../../../shared/friends'
import { follow, hostPosition, type Received } from '../../../shared/listenTogether'
import type { RoomBody, Track } from '../../../shared/types'
import type { SharedTrack } from '../../../../server/protocol'
import { playable } from '../lib/tracks'
import { cardName, useFriends } from './friends'
import { asRoom, setPlaybackBlocker, usePlayer, useTime } from './player'
import { toast } from './ui'

/**
 * Комната совместного прослушивания. Ведущий рассылает, что играет, и следующие треки, участники подстраиваются.
 * Звук каждый берёт со своих источников, по сети идут только номера треков и секунды. Войти может любой,
 * у кого есть код комнаты: по коду на ретрансляторах находится ведущий и id комнаты.
 */

/** Повтор состояния: по нему участники поправляют расхождение, даже если событие потерялось. */
const HEARTBEAT_MS = 4000
/** Позиция ведущего ушла от ожидаемой больше этого: он перемотал, участникам сразу новое состояние. */
const JUMP_SEC = 2
/** Ведущий не ответил за это время на «вхожу»: комнаты, скорее всего, уже нет. */
const JOIN_TIMEOUT_MS = 15_000
/** Участник молчит дольше: он закрыл Nocta, не попрощавшись. Ведущий убирает его из списка. */
const MEMBER_SILENCE_MS = 90_000
const MEMBERS_MAX = 20
/** Участник напоминает ведущему о себе раз в столько тактов: так ведущий видит, кто ушёл не попрощавшись. */
const MEMBER_PING_BEATS = 6

type Role = 'host' | 'member' | null

interface RoomStore {
  role: Role
  /** id комнаты: секрет, его знают только те, у кого есть код. */
  id: string | null
  code: string | null
  /** Ведущий, если я участник. */
  host: string | null
  /** Участники без меня. У участника первым идёт ведущий. */
  members: RoomMember[]
  options: RoomOptions
  /** Что будет дальше: у ведущего своя очередь, у участника присланное ведущим. */
  upcoming: SharedTrack[]
  /** Удалённые с запретом входа. */
  banned: string[]
  joining: boolean
  create(name?: string): Promise<void>
  joinByCode(code: string): Promise<void>
  join(host: string, room: string, code?: string): void
  leave(): void
  kick(pubkey: string, ban: boolean): void
  passHost(to: string): void
  setOptions(patch: Partial<RoomOptions>): void
  invite(friend: string): void
}

const DEFAULT_OPTIONS: RoomOptions = { name: '', allowAdd: true, locked: false }

function me(): RoomMember {
  const { me: pubkey, profile } = useFriends.getState()
  const member: RoomMember = { pubkey: pubkey!, name: profile?.name || profile?.nick || '' }
  if (profile?.accent) member.accent = profile.accent
  return member
}

export function memberName(member: RoomMember): string {
  const friend = useFriends.getState().friends.find((f) => f.pubkey === member.pubkey)
  return friend ? cardName(friend.card, friend.pubkey) : member.name || `Гость ${member.pubkey.slice(0, 4)}`
}

const shared = (track: Track | undefined): SharedTrack | null => {
  if (!track) return null
  const { filePath: _path, ...rest } = track
  return rest as SharedTrack
}

function currentState(): RoomState {
  const { queue, index, playing } = usePlayer.getState()
  const upcoming = queue.slice(index + 1, index + 1 + ROOM_QUEUE_MAX).flatMap((t) => shared(t) ?? [])
  return { track: shared(queue[index]), position: useTime.getState().position, playing, queue: upcoming }
}

let joinTimer: number | null = null
/** После загрузки трека ведущего: на эту позицию перемотать, когда звук найдётся. */
let pending: Received | null = null
/** Когда участник подавал голос в последний раз. */
const lastHeard = new Map<string, number>()
/** Треки, которые поставили слушатели: следующий встаёт за ними. */
const roomAdded = new Set<string>()

const send = (to: string, body: Omit<RoomBody, 'room'> & { room?: string }) =>
  window.nocta.friendsRoomSend(to, { room: useRoom.getState().id!, ...body } as RoomBody)

/** Кому можно писать и видна ли комната друзьям в статусе. */
function syncPeers(): void {
  const { role, id, members, host } = useRoom.getState()
  if (role === 'host') window.nocta.friendsSetRoom(id, members.map((m) => m.pubkey), !useRoom.getState().options.locked)
  else if (role === 'member') window.nocta.friendsSetRoom(null, [host!, ...members.map((m) => m.pubkey)], false)
  else window.nocta.friendsSetRoom(null, [], false)
}

function announce(): void {
  const { role, code, id, options } = useRoom.getState()
  if (role === 'host' && code) void window.nocta.roomAnnounce(code, options.locked ? null : id, options.name).catch(() => {})
}

export const useRoom = create<RoomStore>((set, get) => {
  const reset = () => {
    if (joinTimer) window.clearTimeout(joinTimer)
    joinTimer = null
    pending = null
    lastHeard.clear()
    set({ role: null, id: null, code: null, host: null, members: [], options: DEFAULT_OPTIONS, upcoming: [], banned: [], joining: false })
    syncPeers()
  }

  return {
    role: null,
    id: null,
    code: null,
    host: null,
    members: [],
    options: DEFAULT_OPTIONS,
    upcoming: [],
    banned: [],
    joining: false,
    async create(name = '') {
      if (get().role) return
      const code = await window.nocta.roomCode()
      set({ role: 'host', id: newMessageId(), code, host: null, members: [], options: { ...DEFAULT_OPTIONS, name: name.trim().slice(0, 40) }, banned: [] })
      syncPeers()
      announce()
    },
    async joinByCode(code) {
      if (get().role === 'host') return toast('Сначала закройте свою комнату', 'error')
      set({ joining: true })
      // Имя для ведущего: профиль могли поменять только что.
      await useFriends.getState().loadProfile().catch(() => {})
      try {
        const found = await window.nocta.roomFind(code)
        if (found.host === useFriends.getState().me) {
          set({ joining: false })
          return toast('Это ваша комната')
        }
        get().join(found.host, found.room, code.toUpperCase().replace(/[\s-]/g, ''))
      } catch (e) {
        set({ joining: false })
        toast((e as Error).message, 'error')
      }
    },
    join(host, room, code) {
      if (get().role === 'host') return toast('Сначала закройте свою комнату', 'error')
      if (get().role === 'member') get().leave()
      set({ role: 'member', id: room, code: code ?? null, host, members: [], joining: true })
      syncPeers()
      void send(host, { op: 'join', card: me() })
      joinTimer = window.setTimeout(() => {
        if (get().role === 'member' && get().id === room && get().joining) {
          reset()
          toast('Не удалось войти: комнату закрыли или ведущий не на связи', 'error')
        }
      }, JOIN_TIMEOUT_MS)
    },
    leave() {
      const { role, host, members, code } = get()
      if (role === 'member' && host) void send(host, { op: 'leave' })
      if (role === 'host') {
        members.forEach((m) => void send(m.pubkey, { op: 'end' }))
        if (code) void window.nocta.roomAnnounce(code, null, '').catch(() => {})
      }
      reset()
    },
    kick(pubkey, ban) {
      const { role, members, banned } = get()
      if (role !== 'host') return
      void send(pubkey, { op: 'kick', reason: ban ? 'banned' : 'kicked' })
      set({ members: members.filter((m) => m.pubkey !== pubkey), banned: ban ? [...new Set([...banned, pubkey])] : banned })
      syncPeers()
      broadcast()
    },
    passHost(to) {
      const { role, members, options, code } = get()
      if (role !== 'host' || !members.some((m) => m.pubkey === to)) return
      // Новый ведущий получает участников (без себя, плюс прежний ведущий), правила и код: объявит комнату сам.
      const newHost = members.find((m) => m.pubkey === to)!
      void send(to, { op: 'host', card: newHost, state: currentState(), members: [...members.filter((m) => m.pubkey !== to), me()], options, ...(code ? { code } : {}) })
      // Остальным: ведущий теперь он, состояние будет приходить от него.
      for (const m of members) if (m.pubkey !== to) void send(m.pubkey, { op: 'host', card: newHost })
      set({ role: 'member', host: to, members: [newHost, ...members.filter((m) => m.pubkey !== to)], joining: false })
      syncPeers()
    },
    setOptions(patch) {
      if (get().role !== 'host') return
      set({ options: { ...get().options, ...patch } })
      syncPeers()
      announce()
      broadcast()
    },
    invite(friend) {
      const { role, id, code, options } = get()
      if (role !== 'host' || !id || !code) return
      void send(friend, { op: 'invite', code, options }).then((ok) => toast(ok ? 'Приглашение отправлено' : 'Не удалось отправить приглашение', ok ? undefined : 'error'))
    }
  }
})

function broadcast(): void {
  const { role, members, options } = useRoom.getState()
  if (role !== 'host') return
  const state = currentState()
  useRoom.setState({ upcoming: state.queue ?? [] })
  if (!members.length) return
  const list = [me(), ...members]
  for (const m of members) void send(m.pubkey, { op: 'state', state, members: list, options })
}

function apply(state: RoomState, via: 'direct' | 'relay'): void {
  const player = usePlayer.getState()
  const current = player.queue[player.index]
  const received: Received = { trackId: state.track?.id ?? null, position: state.position, playing: state.playing, receivedAt: Date.now(), via }
  const action = follow(
    { trackId: current?.id ?? null, position: useTime.getState().position, playing: player.playing, loading: player.loading },
    received,
    Date.now()
  )
  asRoom(() => {
    if (action.load && state.track) {
      const tracks = playable([state.track])
      if (!tracks.length) return
      pending = received
      player.playTracks(tracks, 0)
      return
    }
    if (action.seek !== undefined) player.seek(action.seek)
    if (action.play !== undefined && action.play !== usePlayer.getState().playing) player.toggle()
  })
}

type RoomEvent = Parameters<Parameters<typeof window.nocta.onFriendsRoom>[0]>[0]

function asHost({ from, message: m }: RoomEvent): void {
  const room = useRoom.getState()
  lastHeard.set(from, Date.now())
  const inRoom = room.members.some((x) => x.pubkey === from)
  if (m.op === 'join') {
    // Участник напоминает о себе: состояние он и так получает каждые несколько секунд.
    if (inRoom) return
    const reason = room.banned.includes(from) ? 'banned' : room.options.locked ? 'locked' : room.members.length >= MEMBERS_MAX ? 'full' : null
    if (reason) {
      // Отказать можно и постороннему: на время ответа он в списке тех, кому можно писать.
      window.nocta.friendsSetRoom(room.id, [...room.members.map((x) => x.pubkey), from], !room.options.locked)
      void send(from, { op: 'deny', reason }).finally(syncPeers)
      return
    }
    const card = m.card?.pubkey === from ? m.card : { pubkey: from, name: '' }
    useRoom.setState({ members: [...room.members, card] })
    syncPeers()
    toast(`${memberName(card)} в комнате`)
    broadcast()
  } else if (m.op === 'leave' && inRoom) {
    const left = room.members.find((x) => x.pubkey === from)!
    useRoom.setState({ members: room.members.filter((x) => x.pubkey !== from) })
    syncPeers()
    toast(`${memberName(left)} больше не в комнате`)
    broadcast()
  } else if (m.op === 'add' && inRoom && m.track) {
    if (!room.options.allowAdd) return
    const tracks = playable([m.track])
    if (!tracks.length) return
    // Треки слушателей играют сразу после текущего, по порядку добавления, а не в конце длинной очереди.
    const { queue, index } = usePlayer.getState()
    let at = index + 1
    while (at < queue.length && roomAdded.has(queue[at].id)) at++
    roomAdded.add(tracks[0].id)
    if (!queue.length) asRoom(() => usePlayer.getState().playTracks(tracks))
    else usePlayer.setState({ queue: [...queue.slice(0, at), tracks[0], ...queue.slice(at)] })
    toast(`${memberName(room.members.find((x) => x.pubkey === from)!)}: «${m.track.title}» в очереди`)
    broadcast()
  }
}

function asMember({ from, via, message: m }: RoomEvent): void {
  const room = useRoom.getState()
  if (from !== room.host) return
  if (m.op === 'end' || m.op === 'kick' || m.op === 'deny') {
    const text =
      m.op === 'end'
        ? 'Ведущий закрыл комнату'
        : m.op === 'kick'
          ? m.reason === 'banned'
            ? 'Ведущий удалил вас из комнаты и запретил входить'
            : 'Ведущий удалил вас из комнаты'
          : m.reason === 'banned'
            ? 'Вход в эту комнату вам запрещён'
            : m.reason === 'full'
              ? 'В комнате нет мест'
              : 'Ведущий закрыл вход в комнату'
    useRoom.setState({ role: null, id: null, code: null, host: null, members: [], upcoming: [], joining: false })
    syncPeers()
    toast(text, m.op === 'end' ? undefined : 'error')
    return
  }
  if (m.op === 'host' && m.card && m.card.pubkey !== useFriends.getState().me) {
    // Ведущего передали другому участнику.
    useRoom.setState({ host: m.card.pubkey, members: [m.card, ...room.members.filter((x) => x.pubkey !== m.card!.pubkey)] })
    syncPeers()
    toast(`Теперь ведущий ${memberName(m.card)}`)
    return
  }
  if (m.op === 'host') {
    // Ведущего передали мне: участники от прежнего, правила и код.
    const myKey = useFriends.getState().me
    useRoom.setState({
      role: 'host',
      host: null,
      members: (m.members ?? []).filter((x) => x.pubkey !== myKey),
      options: m.options ?? DEFAULT_OPTIONS,
      code: m.code ?? room.code,
      joining: false
    })
    syncPeers()
    announce()
    toast('Теперь вы ведущий комнаты')
    broadcast()
    return
  }
  if (m.op === 'state' && m.state) {
    if (joinTimer) window.clearTimeout(joinTimer)
    joinTimer = null
    if (room.joining) toast('Вы в комнате. Треки переключает ведущий')
    const myKey = useFriends.getState().me
    useRoom.setState({
      joining: false,
      members: (m.members ?? room.members).filter((x) => x.pubkey !== myKey),
      options: m.options ?? room.options,
      upcoming: m.state.queue ?? []
    })
    syncPeers()
    apply(m.state, via)
  }
}

function onMessage(event: RoomEvent): void {
  const room = useRoom.getState()
  const m = event.message
  if (m.op === 'invite') {
    if (room.role) return
    const friend = useFriends.getState().friends.find((f) => f.pubkey === event.from)
    const name = friend ? cardName(friend.card, friend.pubkey) : 'Друг'
    roomInvites.add({ from: event.from, name, room: m.room, code: m.code, title: m.options?.name ?? '' })
    return
  }
  // Сообщение о другой комнате (старой или чужой) ничего не делает.
  if (m.room !== room.id) return
  if (room.role === 'host') asHost(event)
  else if (room.role === 'member') asMember(event)
}

/** Приглашения от друзей: показываются карточкой, пока человек не ответит. */
export interface RoomInvite {
  from: string
  name: string
  room: string
  code?: string
  title: string
}
export const useRoomInvites = create<{ list: RoomInvite[] }>(() => ({ list: [] }))
const roomInvites = {
  add(invite: RoomInvite) {
    const list = useRoomInvites.getState().list.filter((x) => x.from !== invite.from)
    useRoomInvites.setState({ list: [invite, ...list].slice(0, 5) })
    toast(`${invite.name} зовёт слушать вместе`)
  }
}
export function dismissInvite(from: string): void {
  useRoomInvites.setState({ list: useRoomInvites.getState().list.filter((x) => x.from !== from) })
}

let roomInitialized = false

export function initRoom(): void {
  if (roomInitialized) return
  roomInitialized = true
  window.nocta.onFriendsRoom(onMessage)
  // Участник не управляет сам: трек, паузу и перемотку ведёт ведущий. «В очередь» уходит ведущему, если он разрешил.
  setPlaybackBlocker((action, tracks) => {
    const room = useRoom.getState()
    if (room.role !== 'member') return null
    if (action === 'queue') {
      if (!room.options.allowAdd) return 'Ведущий не разрешил добавлять треки'
      for (const t of tracks ?? []) {
        const track = shared(t)
        if (track) void send(room.host!, { op: 'add', track })
      }
      toast(tracks && tracks.length > 1 ? 'Треки отправлены ведущему' : 'Трек отправлен ведущему')
      return ''
    }
    return 'Треки переключает ведущий комнаты'
  })
  usePlayer.subscribe((s, prev) => {
    // Ведущий: смена трека, пауза и правка очереди уходят сразу.
    if (s.queue[s.index]?.id !== prev.queue[prev.index]?.id || s.playing !== prev.playing || s.queue !== prev.queue) broadcast()
    // Участник: трек ведущего нашёлся и загрузился, теперь встать на его позицию.
    if (pending && prev.loading && !s.loading) {
      const target = hostPosition(pending, Date.now())
      const wantPlay = pending.playing
      pending = null
      asRoom(() => {
        s.seek(target)
        if (wantPlay !== usePlayer.getState().playing) s.toggle()
      })
    }
  })
  // Ведущий перемотал: позиция ушла от ожидаемой.
  let last = { position: 0, at: Date.now() }
  useTime.subscribe((t) => {
    if (useRoom.getState().role !== 'host') return
    const now = Date.now()
    const expected = last.position + (usePlayer.getState().playing ? (now - last.at) / 1000 : 0)
    if (Math.abs(t.position - expected) > JUMP_SEC) broadcast()
    last = { position: t.position, at: now }
  })
  let beat = 0
  window.setInterval(() => {
    beat++
    const room = useRoom.getState()
    if (room.role === 'host') {
      // Кто давно молчит, тот закрыл Nocta, не попрощавшись.
      const now = Date.now()
      const alive = room.members.filter((m) => now - (lastHeard.get(m.pubkey) ?? now) < MEMBER_SILENCE_MS)
      if (alive.length !== room.members.length) {
        useRoom.setState({ members: alive })
        syncPeers()
      }
      broadcast()
    } else if (room.role === 'member' && !room.joining && room.host && beat % MEMBER_PING_BEATS === 0) {
      // Участник раз в 4 секунды напоминает о себе: ведущий по этому знает, что он ещё здесь.
      void send(room.host, { op: 'join', card: me() })
    }
  }, HEARTBEAT_MS)
}
