import { create } from 'zustand'
import type { SyncStatus } from '../../../shared/types'
import { useFriends } from './friends'
import { toast } from './ui'

/** Аккаунт на этом устройстве: вход по коду, ключ восстановления, синхронизация и выход. */
interface AccountStore {
  device: string
  sync: SyncStatus
  /** Вход на этом устройстве: код на экране, пока другое устройство его не подтвердит. */
  login: { code: string; expires: number } | null
  init(): Promise<void>
  startLogin(): Promise<void>
  cancelLogin(): void
  loginWithKey(text: string): Promise<boolean>
}

let accountListenersBound = false

export const useAccount = create<AccountStore>((set, get) => ({
  device: '',
  sync: { on: false, state: 'idle' },
  login: null,
  async init() {
    const [info, sync] = await Promise.all([window.nocta.accountInfo(), window.nocta.syncStatus()])
    set({ device: info.device, sync })
    if (accountListenersBound) return
    accountListenersBound = true
    window.nocta.onSyncStatus((status) => set({ sync: status }))
    window.nocta.onAccountLogin((event) => {
      set({ login: null })
      if (event.state === 'done') toast(event.name ? `Вы вошли как ${event.name}. Медиатека и друзья подтягиваются` : 'Вы вошли. Медиатека и друзья подтягиваются')
      else toast('Код устарел. Откройте вход заново', 'error')
    })
  },
  async startLogin() {
    try {
      set({ login: await window.nocta.accountLoginStart() })
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  },
  cancelLogin() {
    if (!get().login) return
    set({ login: null })
    void window.nocta.accountLoginCancel()
  },
  async loginWithKey(text) {
    try {
      useFriends.setState(await window.nocta.accountLoginKey(text))
      toast('Вы вошли. Медиатека и друзья подтягиваются')
      return true
    } catch (e) {
      toast((e as Error).message, 'error')
      return false
    }
  }
}))
