import { create } from 'zustand'
import type { PlayEvent } from '../../../shared/recommend'
import { artistKey, dislikeFilter } from '../../../shared/recommend'
import { applyListPatch } from '../../../shared/sync'
import {
  newId,
  type ArtistProfile,
  type FollowedArtist,
  type LibraryData,
  type LibraryPatch,
  type MixCache,
  type ParsedPlaylist,
  type Playlist,
  type PlayerSession,
  type Track
} from '../../../shared/types'
import { useSettings } from './settings'

const HISTORY_LIMIT = 200
const PLAYS_LIMIT = 3000
/** Короче этой доли запуск не считается: случайный клик не должен портить рекомендации. */
const MIN_COUNTED_FRACTION = 0.02

interface LibraryState {
  playlists: Playlist[]
  liked: Track[]
  /** «Не нравится»: скрыты везде, кроме поиска и своих плейлистов (dislikeFilter). */
  disliked: Track[]
  history: Track[]
  plays: PlayEvent[]
  mix?: MixCache
  session?: PlayerSession
  sourceChoices: Record<string, Track>
  followed: FollowedArtist[]
  localTracks: Track[]
  /** Номер последней применённой правки с другого устройства. */
  syncRev: number

  load(): Promise<void>
  /** Правка с другого устройства того же аккаунта: поверх своего состояния, свежие изменения окна не теряются. */
  applySync(patch: LibraryPatch): void
  flush(): Promise<void>
  setLocalTracks(tracks: Track[]): void
  saveSession(session: PlayerSession | undefined): void
  setMix(mix: MixCache): void
  setSourceChoice(trackId: string, option: Track | null): void

  toggleLike(track: Track): void
  /** Ставит или снимает «Не нравится». Поставленный убирает трек из любимых и из готового микса. */
  toggleDislike(track: Track): void
  toggleFollow(profile: Pick<ArtistProfile, 'name' | 'picture' | 'ids'>): void
  pushHistory(track: Track): void
  recordPlay(track: Track, fraction: number): void
  clearHistory(): void

  createPlaylist(name: string, tracks?: Track[]): Playlist
  addImported(parsed: ParsedPlaylist[]): Playlist[]
  renamePlaylist(id: string, name: string): void
  setPlaylistCover(id: string, cover: string | undefined): void
  setPlaylistHidden(id: string, hidden: boolean): void
  deletePlaylist(id: string): void
  addToPlaylist(id: string, tracks: Track[]): number
  removeFromPlaylist(id: string, trackId: string): void
  moveInPlaylist(id: string, from: number, to: number): void
  patchTrack(trackId: string, patch: Partial<Track>): void
}

let saveTimer = 0

function snapshot(s: LibraryState): LibraryData {
  return {
    playlists: s.playlists,
    liked: s.liked,
    disliked: s.disliked,
    history: s.history,
    plays: s.plays,
    mix: s.mix,
    session: s.session,
    sourceChoices: s.sourceChoices,
    followed: s.followed,
    syncRev: s.syncRev
  }
}

function persist(immediate = false): void {
  window.clearTimeout(saveTimer)
  if (immediate) {
    window.nocta.saveLibrary(snapshot(useLibrary.getState())).catch(() => {})
    return
  }
  saveTimer = window.setTimeout(() => {
    window.nocta.saveLibrary(snapshot(useLibrary.getState())).catch(() => {})
  }, 250)
}

function recording(): boolean {
  const { keepHistory, privateMode } = useSettings.getState().settings
  return keepHistory && !privateMode
}

function unique(tracks: Track[]): Track[] {
  const seen = new Set<string>()
  return tracks.filter((t) => !seen.has(t.id) && Boolean(seen.add(t.id)))
}

const SEARCH_KEY = 'nocta.search.history'
function readRecent(): Track[] {
  try {
    const data = JSON.parse(localStorage.getItem(SEARCH_KEY) ?? '[]')
    return Array.isArray(data) ? data.filter(t => t?.id && t.title).slice(0, 24) : []
  } catch { return [] }
}

export const useRecentSearch = create<{ tracks: Track[] }>(() => ({ tracks: readRecent() }))
export function rememberSearch(track?: Track) {
  if (track && !recording()) return
  const tracks = track ? unique([track, ...useRecentSearch.getState().tracks]).slice(0, 24) : []
  useRecentSearch.setState({ tracks })
  try {
    if (tracks.length) localStorage.setItem(SEARCH_KEY, JSON.stringify(tracks))
    else localStorage.removeItem(SEARCH_KEY)
  } catch { /* При запрете хранилища история остаётся в памяти. */ }
}

export const useLibrary = create<LibraryState>((set, get) => {
  const change = (patch: Partial<LibraryState>) => {
    set(patch)
    persist()
  }
  const updatePlaylist = (id: string, fn: (p: Playlist) => Partial<Playlist>) => {
    change({
      playlists: get().playlists.map((p) => (p.id === id ? { ...p, ...fn(p), updatedAt: Date.now() } : p))
    })
  }

  return {
    playlists: [],
    liked: [],
    disliked: [],
    history: [],
    plays: [],
    sourceChoices: {},
    followed: [],
    localTracks: [],
    syncRev: 0,

    async load() {
      const [data, localTracks] = await Promise.all([window.nocta.loadLibrary(), window.nocta.localTracks()])
      set({ ...data, plays: data.plays ?? [], disliked: data.disliked ?? [], sourceChoices: data.sourceChoices ?? {}, followed: data.followed ?? [], syncRev: data.syncRev ?? 0, localTracks })
    },
    applySync(patch) {
      const { liked, playlists, followed, disliked, history } = get()
      set({
        liked: applyListPatch(liked, patch.liked, (t) => t.id),
        playlists: applyListPatch(playlists, patch.playlists, (p) => p.id),
        followed: applyListPatch(followed, patch.followed, (a) => a.key),
        disliked: patch.disliked ? applyListPatch(disliked, patch.disliked, (t) => t.id) : disliked,
        history: patch.history ? applyListPatch(history, patch.history, (t) => t.id).slice(0, HISTORY_LIMIT) : history,
        syncRev: Math.max(get().syncRev, patch.rev)
      })
      // Сохраняем syncRev сразу, чтобы главный процесс не держал сверку на паузе.
      persist(true)
    },
    async flush() {
      window.clearTimeout(saveTimer)
      await window.nocta.saveLibrary(snapshot(get()))
    },
    setLocalTracks: (localTracks) => set({ localTracks }),
    saveSession: (session) => change({ session }),
    setMix: (mix) => change({ mix }),
    setSourceChoice(trackId, option) {
      const { [trackId]: _previous, ...rest } = get().sourceChoices
      change({ sourceChoices: option ? { ...rest, [trackId]: option } : rest })
    },

    toggleLike(track) {
      const { liked, disliked } = get()
      const exists = liked.some((t) => t.id === track.id)
      if (exists) return change({ liked: liked.filter((t) => t.id !== track.id) })
      // Лайк и «Не нравится» взаимоисключающие: лайк снимает дизлайк этой песни.
      const otherSongs = dislikeFilter([track])
      change({ liked: [track, ...liked], disliked: disliked.filter(otherSongs) })
    },
    toggleDislike(track) {
      const { disliked, liked, mix } = get()
      if (disliked.some((t) => t.id === track.id)) return change({ disliked: disliked.filter((t) => t.id !== track.id) })
      const keep = dislikeFilter([track])
      change({
        disliked: [track, ...disliked],
        liked: liked.filter(keep),
        mix: mix && { ...mix, tracks: mix.tracks.filter(keep) }
      })
    },
    toggleFollow({ name, picture, ids }) {
      const key = artistKey(name)
      const { followed } = get()
      const exists = followed.some((a) => a.key === key)
      change({
        followed: exists ? followed.filter((a) => a.key !== key) : [{ key, name, picture, ids, followedAt: Date.now() }, ...followed]
      })
    },
    pushHistory(track) {
      if (!recording()) return
      change({ history: [track, ...get().history.filter((t) => t.id !== track.id)].slice(0, HISTORY_LIMIT) })
    },
    recordPlay(track, fraction) {
      if (!recording() || fraction < MIN_COUNTED_FRACTION) return
      const event: PlayEvent = { trackId: track.id, title: track.title, artist: track.artist, at: Date.now(), fraction }
      change({ plays: [...get().plays, event].slice(-PLAYS_LIMIT) })
    },
    clearHistory: () => {
      rememberSearch()
      change({ history: [], plays: [], mix: undefined })
    },

    createPlaylist(name, tracks = []) {
      const now = Date.now()
      const playlist: Playlist = { id: newId(), name, tracks: unique(tracks), createdAt: now, updatedAt: now }
      change({ playlists: [playlist, ...get().playlists] })
      return playlist
    },
    addImported(parsed) {
      const now = Date.now()
      const created: Playlist[] = parsed.map((p) => ({
        id: newId(),
        name: p.name,
        cover: p.cover,
        origin: p.origin,
        tracks: unique(p.tracks),
        createdAt: now,
        updatedAt: now
      }))
      change({ playlists: [...created, ...get().playlists] })
      return created
    },
    renamePlaylist: (id, name) => updatePlaylist(id, () => ({ name })),
    setPlaylistCover: (id, cover) => updatePlaylist(id, () => ({ cover })),
    setPlaylistHidden: (id, hidden) => updatePlaylist(id, () => ({ hiddenFromFriends: hidden || undefined })),
    deletePlaylist: (id) => change({ playlists: get().playlists.filter((p) => p.id !== id) }),
    addToPlaylist(id, tracks) {
      const playlist = get().playlists.find((p) => p.id === id)
      if (!playlist) return 0
      const fresh = tracks.filter((t) => !playlist.tracks.some((x) => x.id === t.id))
      updatePlaylist(id, (p) => ({ tracks: [...p.tracks, ...fresh] }))
      return fresh.length
    },
    removeFromPlaylist: (id, trackId) =>
      updatePlaylist(id, (p) => ({ tracks: p.tracks.filter((t) => t.id !== trackId) })),
    moveInPlaylist: (id, from, to) =>
      updatePlaylist(id, (p) => {
        const tracks = [...p.tracks]
        const [item] = tracks.splice(from, 1)
        tracks.splice(to, 0, item)
        return { tracks }
      }),
    patchTrack(trackId, patch) {
      const apply = (list: Track[]) => list.map((t) => (t.id === trackId ? { ...t, ...patch } : t))
      change({
        liked: apply(get().liked),
        history: apply(get().history),
        playlists: get().playlists.map((p) =>
          p.tracks.some((t) => t.id === trackId) ? { ...p, tracks: apply(p.tracks) } : p
        )
      })
    }
  }
})
