import { create } from 'zustand'
import type { FriendCard } from '../../../shared/friends'
import type { ImageKind } from '../../../../server/protocol'
import type { FriendsState, LocalProfile } from '../../../shared/types'
import { prepareShareImages } from '../lib/shareImages'
import { toast, useUi } from './ui'

interface FriendsStore extends FriendsState {
  ready: boolean
  /** Свой профиль: имя, ник, «о себе», цвет и картинки. */
  profile: LocalProfile | null
  loadProfile(): Promise<void>
  updateProfile(patch: Partial<LocalProfile>): Promise<void>
  setProfileImage(kind: ImageKind, bytes: Uint8Array | null): Promise<void>
  init(): Promise<void>
  enable(): Promise<void>
  /** true, если заявка ушла: поле кода можно очистить. */
  add(code: string): Promise<boolean>
  /** Заявка человеку из поиска по нику. */
  addKey(pubkey: string, name: string): Promise<boolean>
  answer(pubkey: string, accept: boolean): Promise<void>
  remove(pubkey: string): Promise<void>
}

const EMPTY: FriendsState = {
  enabled: false,
  chats: {},
  imagesKey: '',
  me: null,
  direct: true,
  connected: [],
  persistent: true,
  code: null,
  link: null,
  friends: [],
  incoming: [],
  outgoing: [],
  relays: { online: 0, total: 0 }
}

export const shortKey = (pubkey: string) => `${pubkey.slice(0, 4)}…${pubkey.slice(-4)}`

/** Имя приходит от самого человека и может быть пустым: тогда ник или короткая метка ключа. */
export function cardName(card: FriendCard, pubkey?: string): string {
  return card.name || card.nick || (pubkey ? `Друг ${shortKey(pubkey)}` : 'Без имени')
}

let friendsListenersBound = false
let preparedImagesFor = ''

function prepareShare(key: string): void {
  if (key === preparedImagesFor) return
  preparedImagesFor = key
  void window.nocta
    .friendsProfile()
    .then((p) => prepareShareImages(p, key))
    .then((images) => window.nocta.friendsShareImages(images))
    .catch(() => (preparedImagesFor = ''))
}

export const useFriends = create<FriendsStore>((set, get) => {
  const run = async (action: () => Promise<FriendsState>): Promise<boolean> => {
    try {
      set(await action())
      return true
    } catch (e) {
      toast((e as Error).message, 'error')
      return false
    }
  }

  return {
    ...EMPTY,
    ready: false,
    profile: null,
    loadProfile: async () => set({ profile: await window.nocta.friendsProfile() }),
    /** Ошибка проверки (например, ник) остаётся у вызывающего: форма показывает её у поля. */
    updateProfile: async (patch) => set({ profile: await window.nocta.friendsUpdateProfile(patch) }),
    setProfileImage: async (kind, bytes) => {
      try {
        set({ profile: await window.nocta.friendsProfileImage(kind, bytes) })
      } catch (e) {
        toast((e as Error).message, 'error')
      }
    },
    async init() {
      const [first, profile] = await Promise.all([window.nocta.friendsState(), window.nocta.friendsProfile()])
      set({ ...first, profile, ready: true })
      prepareShare(first.imagesKey)
      if (friendsListenersBound) return
      friendsListenersBound = true
      // Профиль пришёл с другого устройства того же аккаунта.
      window.nocta.onFriendsProfile((profile) => set({ profile }))
      window.nocta.onFriendsChanged((state) => {
        prepareShare(state.imagesKey)
        const known = new Set(get().incoming.map((r) => r.pubkey))
        state.incoming
          .filter((r) => !known.has(r.pubkey))
          .forEach((r) => toast(`${cardName(r.card, r.pubkey)} хочет добавить вас в друзья`))
        // Новое сообщение видно сразу, если открыта не эта переписка.
        const route = useUi.getState().route
        for (const [pubkey, chat] of Object.entries(state.chats)) {
          const was = get().chats[pubkey]?.unread ?? 0
          const open = route.name === 'chat' && route.pubkey === pubkey
          if (chat.unread > was && !open && chat.last && !chat.last.mine) {
            const friend = state.friends.find((f) => f.pubkey === pubkey)
            toast(`${friend ? cardName(friend.card, pubkey) : 'Друг'}: ${chat.last.text.slice(0, 80)}`)
          }
        }
        const before = new Set(get().friends.map((f) => f.pubkey))
        state.friends
          .filter((f) => !before.has(f.pubkey) && get().outgoing.some((r) => r.pubkey === f.pubkey))
          .forEach((f) => toast(`${cardName(f.card, f.pubkey)} теперь ваш друг`))
        set(state)
      })
    },
    enable: async () => {
      await run(() => window.nocta.friendsEnable())
    },
    add: (code) => run(() => window.nocta.friendsAdd(code)),
    addKey: (pubkey, name) => run(() => window.nocta.friendsAddKey(pubkey, name)),
    answer: async (pubkey, accept) => {
      await run(() => window.nocta.friendsAnswer(pubkey, accept))
    },
    remove: async (pubkey) => {
      await run(() => window.nocta.friendsRemove(pubkey))
    }
  }
})
