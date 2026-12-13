import type { FriendsState, ImportProgress, NoctaApi, ScanProgress } from '../shared/types'

/** Чем окно связано с главным процессом: IPC Electron на Windows, мост Node.js на Android. */
export interface Transport {
  platform: NoctaApi['platform']
  invoke(name: string, args: unknown[]): Promise<{ ok: true; value: unknown } | { ok: false; error: string }>
  on(channel: string, cb: (payload: unknown) => void): () => void
  send(channel: string, args: unknown[]): void
  setZoom(factor: number): void
  pathForFile(file: File): string
  /** Сбросить кэш картинок и ресурсов окна: окно скрыто, память нужнее. */
  clearCache(): void
}

export function buildApi(t: Transport): NoctaApi {
  async function call<T>(name: string, ...args: unknown[]): Promise<T> {
    const res = await t.invoke(name, args)
    if (!res.ok) throw new Error(res.error)
    return res.value as T
  }
  const listen = <T>(channel: string, cb: (payload: T) => void) => t.on(channel, cb as (payload: unknown) => void)
  const send = (channel: string, ...args: unknown[]) => t.send(channel, args)

  return {
    platform: t.platform,
    search: (query) => call('search', query),
    home: () => call('home'),
    artistProfile: (ref) => call('artistProfile', ref),
    artistTop: (name, links) => call('artistTop', name, links),
    releases: (artists) => call('releases', artists),
    searchPlaylists: (query) => call('searchPlaylists', query),
    topPlaylists: () => call('topPlaylists'),
    similar: (track) => call('similar', track),
    resolve: (track) => call('resolve', track),
    sources: (track) => call('sources', track),
    trackStats: (source, sourceId) => call('trackStats', source, sourceId),
    trackComments: (source, sourceId) => call('trackComments', source, sourceId),
    streamOf: (track) => call('streamOf', track),
    findCover: (track) => call('findCover', track),
    mixCandidates: (seeds) => call('mixCandidates', seeds),
    lyrics: (track) => call('lyrics', track),

    friendsState: () => call('friendsState'),
    friendsEnable: () => call('friendsEnable'),
    friendsAdd: (code) => call('friendsAdd', code),
    friendsAnswer: (pubkey, accept) => call('friendsAnswer', pubkey, accept),
    friendsRemove: (pubkey) => call('friendsRemove', pubkey),
    onFriendsChanged: (cb) => listen<FriendsState>('friends-changed', cb),
    friendsSignal: (to, kind, sdp, dev) => send('friends-signal', to, kind, sdp, dev),
    friendsChannel: (pubkey, open, dev) => send('friends-channel', pubkey, open, dev),
    friendsChannelMessage: (pubkey, data) => send('friends-channel-message', pubkey, data),
    onFriendsSignal: (cb) => listen('friends-signal', cb),
    onFriendsHello: (cb) => listen<string>('friends-hello', cb),
    onFriendsSend: (cb) => listen('friends-send', cb),
    friendsProfile: () => call('friendsProfile'),
    friendsUpdateProfile: (patch) => call('friendsUpdateProfile', patch),
    friendsProfileImage: (kind, bytes) => call('friendsProfileImage', kind, bytes),
    friendsShareImages: (images) => call('friendsShareImages', images),
    friendsShelf: (pubkey, ask) => call('friendsShelf', pubkey, ask),
    friendsPlaylist: (pubkey, pid) => call('friendsPlaylist', pubkey, pid),
    onFriendsShelf: (cb) => listen<string>('friends-shelf', cb),
    onOpenChat: (cb) => listen<string>('open-chat', cb),
    spotifyStatus: () => call('spotifyStatus'),
    spotifyConnect: (clientId) => call('spotifyConnect', clientId),
    spotifyCancel: () => call('spotifyCancel'),
    spotifyDisconnect: () => call('spotifyDisconnect'),
    friendsSearch: (query) => call('friendsSearch', query),
    friendsAddKey: (pubkey, name) => call('friendsAddKey', pubkey, name),
    friendsChat: (pubkey) => call('friendsChat', pubkey),
    friendsSendChat: (pubkey, text, track) => call('friendsSendChat', pubkey, text, track),
    friendsRetryChat: (pubkey, id) => call('friendsRetryChat', pubkey, id),
    friendsReadChat: (pubkey) => call('friendsReadChat', pubkey),
    friendsRoomSend: (to, body) => call('friendsRoomSend', to, body),
    friendsSetRoom: (room, peers, announce) => send('friends-set-room', room, peers, announce),
    roomCode: () => call('roomCode'),
    roomAnnounce: (code, room, name) => call('roomAnnounce', code, room, name),
    roomFind: (code) => call('roomFind', code),
    onFriendsProfile: (cb) => listen('friends-profile', cb),
    accountInfo: () => call('accountInfo'),
    accountLoginStart: () => call('accountLoginStart'),
    accountLoginCancel: () => call('accountLoginCancel'),
    onAccountLogin: (cb) => listen('account-login', cb),
    accountLoginKey: (text) => call('accountLoginKey', text),
    accountFindDevice: (code) => call('accountFindDevice', code),
    accountApproveDevice: (pubkey) => call('accountApproveDevice', pubkey),
    accountRecoveryKey: () => call('accountRecoveryKey'),
    accountLogout: (wipe) => call('accountLogout', wipe),
    syncStatus: () => call('syncStatus'),
    syncNow: () => call('syncNow'),
    onSyncStatus: (cb) => listen('sync-status', cb),
    onSyncLibrary: (cb) => listen('sync-library', cb),
    onWindowVisibility: (cb) => listen<boolean>('window-visibility', cb),
    freeMemory: () => t.clearCache(),
    onFriendsRoom: (cb) => listen('friends-room', cb),

    activity: () => call('activity'),
    clearActivity: () => call('clearActivity'),

    importUrl: (url) => call('importUrl', url),
    importText: (text, name) => call('importText', text, name),
    importFiles: (paths) => call('importFiles', paths),
    onImportProgress: (cb) => listen<ImportProgress>('import-progress', cb),
    exportPlaylist: (playlist) => call('exportPlaylist', playlist),

    loadLibrary: () => call('loadLibrary'),
    saveLibrary: (data) => call('saveLibrary', data),
    exportBackup: () => call('exportBackup'),
    exportFullBackup: () => call('exportFullBackup'),
    importBackup: () => call('importBackup'),

    getSettings: () => call('getSettings'),
    setSettings: (patch) => call('setSettings', patch),

    localTracks: () => call('localTracks'),
    addFolder: () => call('addFolder'),
    removeFolder: (folder) => call('removeFolder', folder),
    rescan: () => call('rescan'),
    onScanProgress: (cb) => listen<ScanProgress>('scan-progress', cb),

    windowAction: (action) => send('window-action', action),
    setZoom: (factor) => t.setZoom(factor),
    systemIsDark: () => call('systemIsDark'),
    onSystemTheme: (cb) => listen('system-theme', cb),
    onSourceDown: (cb) => listen('source-down', cb),
    reconnectSources: () => call('reconnectSources'),
    onWindowState: (cb) => listen('window-state', cb),
    onTrayCommand: (cb) => listen('tray-command', cb),
    onSoundpadHotkey: (cb) => listen('soundpad-hotkey', cb),
    soundpadHotkeyStatus: () => call('soundpadHotkeyStatus'),
    setPlaybackState: (state) => send('playback-state', state),
    openExternal: (url) => send('open-external', url),
    showInFolder: (path) => send('show-in-folder', path),
    pathForFile: (file) => t.pathForFile(file),
    relaunch: () => call('relaunch'),
    appInfo: () => call('appInfo'),
    takeProfileLink: () => call('takeProfileLink'),
    onProfileLink: (cb) => listen<string>('profile-link', cb),
    checkUpdate: () => call('checkUpdate'),
    developerUsers: () => call('developerUsers'),
    legacyAccess: () => call('legacyAccess'),
    legacyAccessRemove: () => call('legacyAccessRemove')
  }
}
