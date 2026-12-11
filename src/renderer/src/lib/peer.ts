import { STUN_SERVERS } from '../../../shared/friends'
import { useFriends } from '../store/friends'

/**
 * Прямые каналы WebRTC к друзьям. Они живут в окне, потому что WebRTC есть только в Chromium. Решения, что и кому
 * отправлять, принимает главный процесс: окно лишь соединяет и передаёт строки туда и обратно.
 *
 * Звонит тот, у кого ключ меньше: так оба не начнут соединение одновременно. Описание сеанса уходит одним сообщением
 * после сбора адресов, а не по кандидату: через ретрансляторы идут 2 сообщения на соединение, а не десятки.
 */

/** Сбор адресов через STUN обычно занимает до секунды. Дольше ждать незачем: найденного хватает. */
const GATHER_MS = 4000
/** Звонок без ответа за это время считается неудачным. */
const CALL_TIMEOUT_MS = 20_000
/** Повтор звонка другу, который недавно говорил «я в сети», но канал так и не открылся. */
const RETRY_MS = 30_000
/** «Я в сети» старше этого не повод звонить: друг, скорее всего, уже закрыл Nocta. */
const HELLO_FRESH_MS = 5 * 60_000
const LOOP_MS = 5000

interface Peer {
  pc: RTCPeerConnection
  channel?: RTCDataChannel
  open: boolean
  startedAt: number
  /** Устройство друга на том конце: у одного человека их может быть несколько. */
  dev?: string
}

const peers = new Map<string, Peer>()
const lastHello = new Map<string, number>()
const lastCall = new Map<string, number>()

const isCaller = (me: string | null, friend: string) => Boolean(me) && me! < friend

function close(pubkey: string): void {
  const peer = peers.get(pubkey)
  if (!peer) return
  peers.delete(pubkey)
  peer.channel?.close()
  peer.pc.close()
  if (peer.open) window.nocta.friendsChannel(pubkey, false)
}

function attach(pubkey: string, peer: Peer, channel: RTCDataChannel): void {
  peer.channel = channel
  channel.onopen = () => {
    if (peers.get(pubkey) !== peer) return
    peer.open = true
    window.nocta.friendsChannel(pubkey, true, peer.dev)
  }
  channel.onclose = () => {
    if (peers.get(pubkey) === peer) close(pubkey)
  }
  channel.onmessage = (e) => {
    if (typeof e.data === 'string') window.nocta.friendsChannelMessage(pubkey, e.data)
  }
}

function create(pubkey: string): Peer {
  close(pubkey)
  const pc = new RTCPeerConnection({ iceServers: [{ urls: STUN_SERVERS }] })
  const peer: Peer = { pc, open: false, startedAt: Date.now() }
  peers.set(pubkey, peer)
  pc.onconnectionstatechange = () => {
    if (['failed', 'closed', 'disconnected'].includes(pc.connectionState) && peers.get(pubkey) === peer) close(pubkey)
  }
  pc.ondatachannel = (e) => attach(pubkey, peer, e.channel)
  return peer
}

function gathered(pc: RTCPeerConnection): Promise<string> {
  return new Promise((resolve) => {
    const done = () => resolve(pc.localDescription?.sdp ?? '')
    if (pc.iceGatheringState === 'complete') return done()
    const timer = window.setTimeout(done, GATHER_MS)
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') {
        window.clearTimeout(timer)
        done()
      }
    })
  })
}

async function call(pubkey: string): Promise<void> {
  lastCall.set(pubkey, Date.now())
  const peer = create(pubkey)
  attach(pubkey, peer, peer.pc.createDataChannel('nocta', { ordered: true }))
  await peer.pc.setLocalDescription(await peer.pc.createOffer())
  const sdp = await gathered(peer.pc)
  if (peers.get(pubkey) === peer && sdp) window.nocta.friendsSignal(pubkey, 'offer', sdp)
}

async function answer(from: string, sdp: string, dev?: string): Promise<void> {
  // Новый звонок от того же друга значит, что он перезапустил Nocta: прежний канал уже мёртв.
  const peer = create(from)
  peer.dev = dev
  await peer.pc.setRemoteDescription({ type: 'offer', sdp })
  await peer.pc.setLocalDescription(await peer.pc.createAnswer())
  const reply = await gathered(peer.pc)
  // Ответ адресован звонившему устройству: другие устройства того же друга его не возьмут.
  if (peers.get(from) === peer && reply) window.nocta.friendsSignal(from, 'answer', reply, dev)
}

function shouldCall(pubkey: string, now: number): boolean {
  const { me, direct } = useFriends.getState()
  if (!direct || !isCaller(me, pubkey)) return false
  const peer = peers.get(pubkey)
  if (peer?.open) return false
  if (peer && now - peer.startedAt < CALL_TIMEOUT_MS) return false
  return now - (lastCall.get(pubkey) ?? 0) >= RETRY_MS
}

/** Закрывает каналы к удалённым друзьям и перезванивает тем, кто недавно был в сети. */
function tick(): void {
  if (!peers.size && !lastHello.size) return
  const now = Date.now()
  const friends = new Set(useFriends.getState().friends.map((f) => f.pubkey))
  for (const pubkey of [...peers.keys()]) if (!friends.has(pubkey)) close(pubkey)
  for (const pubkey of friends) {
    const peer = peers.get(pubkey)
    if (peer && !peer.open && now - peer.startedAt > CALL_TIMEOUT_MS) close(pubkey)
    if (now - (lastHello.get(pubkey) ?? 0) < HELLO_FRESH_MS && shouldCall(pubkey, now)) void call(pubkey).catch(() => close(pubkey))
  }
}

let peersInitialized = false

export function initPeers(): void {
  if (peersInitialized) return
  peersInitialized = true
  window.nocta.onFriendsHello((from) => {
    lastHello.set(from, Date.now())
    // «Я в сети» по живому каналу не приходит: раз пришло, друг перезапустился, и наш канал мёртв.
    close(from)
    // Звонящий сразу звонит, не дожидаясь повтора. Отвечающему «я в сети» отвечает главный процесс.
    lastCall.delete(from)
    if (shouldCall(from, Date.now())) void call(from).catch(() => close(from))
  })
  window.nocta.onFriendsSignal(({ from, kind, sdp, dev }) => {
    if (!useFriends.getState().direct) return
    if (kind === 'offer') void answer(from, sdp, dev).catch(() => close(from))
    else {
      const peer = peers.get(from)
      if (peer?.pc.signalingState !== 'have-local-offer') return
      peer.dev = dev
      void peer.pc.setRemoteDescription({ type: 'answer', sdp }).catch(() => close(from))
    }
  })
  window.nocta.onFriendsSend(({ to, data }) => {
    const channel = peers.get(to)?.channel
    if (channel?.readyState === 'open') channel.send(data)
  })
  window.setInterval(tick, LOOP_MS)
}
