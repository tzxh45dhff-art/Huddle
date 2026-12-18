import { Heart, ListEnd, ListPlus, ListStart, MoreHorizontal, Music4, Pause, Play, Plus } from 'lucide-react'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { LibraryTrack, Playlist } from '@/features/music/types'
import { cn } from '@/lib/utils'

/**
 * One song, as a card.
 *
 * The artwork does the identifying — people recognise a cover long before they
 * finish reading a title, which is the whole argument for a grid over a list
 * once songs have art. Everything else is subordinate to it: two lines of text
 * beneath. With a mouse, quick actions float over the cover on hover; on a
 * touch screen, where nothing hovers, one ⋯ button stays visible and holds
 * them all — so a narrow phone card never squeezes the title out.
 *
 * The play affordance sits *on* the cover rather than beside it, so the target
 * is the thing you were already looking at.
 */
export function TrackCard({
  track,
  playing,
  current,
  liked,
  playlists,
  onPlay,
  onQueue,
  onPlayNext,
  onLike,
  onAddToPlaylist,
  onNewPlaylist,
  onRemove,
  removeLabel,
  badge,
}: {
  track: LibraryTrack
  /** A short label over the cover — which kind of upload a search result is. */
  badge?: string
  playing?: boolean
  current?: boolean
  liked?: boolean
  playlists?: Playlist[]
  onPlay: () => void
  /** Line it up without interrupting what the room is already hearing. */
  onQueue?: () => void
  /** Straight after what is playing, rather than the end of the queue. */
  onPlayNext?: () => void
  onLike?: () => void
  onAddToPlaylist?: (playlistId: string) => void
  /** Make one and put this song in it, without leaving the song. */
  onNewPlaylist?: () => void
  onRemove?: () => void
  removeLabel?: string
}) {
  const hasMenu = Boolean(onPlayNext || onQueue || onLike || onAddToPlaylist || onRemove)

  return (
    <div className="group/card relative flex flex-col">
      <button
        type="button"
        onClick={onPlay}
        aria-label={`${current && playing ? 'Pause' : 'Play'} ${track.title}`}
        className={cn(
          'relative aspect-square w-full overflow-hidden rounded-xl bg-white/[0.05] outline-none ring-1 ring-inset transition-all duration-300 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-signal',
          current ? 'ring-signal/50' : 'ring-white/10 group-hover/card:ring-white/20',
        )}
      >
        {track.artwork ? (
          <img
            src={track.artwork}
            alt=""
            loading="lazy"
            /* Nudged in on hover — the cover is the button, so it should feel
               like one without the card itself moving and reflowing the grid. */
            className="size-full object-cover transition-transform duration-500 ease-glass group-hover/card:scale-[1.04]"
          />
        ) : (
          <span className="grid size-full place-items-center text-dusk">
            <Music4 aria-hidden className="size-7" />
          </span>
        )}

        {badge && (
          <span className="absolute left-2 top-2 rounded-full bg-black/65 px-2 py-0.5 text-[0.62rem] font-semibold tracking-[0.02em] text-chalk ring-1 ring-white/15">
            {badge}
          </span>
        )}

        <span
          className={cn(
            'absolute inset-0 bg-gradient-to-t from-void/70 via-transparent to-transparent transition-opacity duration-300',
            current ? 'opacity-100' : 'opacity-0 group-hover/card:opacity-100',
          )}
        />

        <span
          className={cn(
            'absolute bottom-2.5 right-2.5 grid size-10 place-items-center rounded-full bg-chalk text-void shadow-[0_8px_24px_-6px_rgba(0,0,0,0.8)] transition-all duration-300',
            current
              ? 'translate-y-0 opacity-100'
              : 'translate-y-2 opacity-0 group-hover/card:translate-y-0 group-hover/card:opacity-100',
          )}
        >
          {current && playing ? (
            <Pause aria-hidden className="size-4 fill-current" />
          ) : (
            <Play aria-hidden className="size-4 translate-x-px fill-current" />
          )}
        </span>
      </button>

      {/*
        Quick actions for a mouse: they float over the cover on hover, so the
        title underneath keeps its full width. Touch screens have no hover, so
        there they are left out and the ⋯ menu below carries everything.
      */}
      {(onPlayNext || onQueue || onLike) && (
        <div className="pointer-events-none absolute right-2 top-2 flex items-center gap-0.5 rounded-full bg-black/70 p-0.5 opacity-0 ring-1 ring-white/10 transition-opacity duration-200 group-hover/card:pointer-events-auto group-hover/card:opacity-100 group-focus-within/card:pointer-events-auto group-focus-within/card:opacity-100 [@media(hover:none)]:hidden">
          {onPlayNext && (
            <button
              type="button"
              onClick={onPlayNext}
              aria-label={`Play ${track.title} next`}
              className={quickButton}
            >
              <ListStart aria-hidden className="size-3.5" />
            </button>
          )}
          {onQueue && (
            <button
              type="button"
              onClick={onQueue}
              aria-label={`Add ${track.title} to the queue`}
              className={quickButton}
            >
              <ListEnd aria-hidden className="size-3.5" />
            </button>
          )}
          {onLike && (
            <button
              type="button"
              onClick={onLike}
              aria-label={liked ? `Remove ${track.title} from liked` : `Like ${track.title}`}
              aria-pressed={liked}
              className={cn(quickButton, liked && 'text-signal-bright')}
            >
              <Heart aria-hidden className={cn('size-3.5', liked && 'fill-current')} />
            </button>
          )}
        </div>
      )}

      <div className="flex items-start gap-0.5 px-0.5 pt-2.5">
        <div className="min-w-0 flex-1">
          <p
            className={cn(
              'truncate text-[0.84rem] leading-snug',
              current ? 'text-signal-bright' : 'text-chalk',
            )}
            title={track.title}
          >
            {track.title}
          </p>
          {track.artist && (
            <p className="mt-0.5 truncate text-[0.75rem] text-dusk" title={track.artist}>
              {track.artist}
            </p>
          )}
        </div>

        {/* A filled heart is state, so it always shows; tapping it unlikes. */}
        {onLike && liked && (
          <button
            type="button"
            onClick={onLike}
            aria-label={`Remove ${track.title} from liked`}
            aria-pressed
            className="-mr-1 grid size-8 shrink-0 place-items-center rounded-full text-signal-bright outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal"
          >
            <Heart aria-hidden className="size-3.5 fill-current" />
          </button>
        )}

        {hasMenu && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={`More for ${track.title}`}
                className="-mr-1.5 grid size-8 shrink-0 place-items-center rounded-full text-dusk outline-none transition-all duration-200 hover:bg-white/[0.06] hover:text-chalk focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal active:scale-90 data-[state=open]:bg-white/[0.08] data-[state=open]:text-chalk data-[state=open]:opacity-100 md:opacity-0 md:group-hover/card:opacity-100 [@media(hover:none)]:opacity-100"
              >
                <MoreHorizontal aria-hidden className="size-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" collisionPadding={12} className="min-w-56">
              {onPlayNext && (
                <DropdownMenuItem onSelect={onPlayNext} className="cursor-pointer">
                  <ListStart aria-hidden className="size-3.5" />
                  <span>Play next</span>
                </DropdownMenuItem>
              )}
              {onQueue && (
                <DropdownMenuItem onSelect={onQueue} className="cursor-pointer">
                  <ListEnd aria-hidden className="size-3.5" />
                  <span>Add to queue</span>
                </DropdownMenuItem>
              )}
              {onLike && (
                <DropdownMenuItem onSelect={onLike} className="cursor-pointer">
                  <Heart aria-hidden className={cn('size-3.5', liked && 'fill-current text-signal-bright')} />
                  <span>{liked ? 'Remove from liked' : 'Like'}</span>
                </DropdownMenuItem>
              )}

              {/*
                Always offered, even with no playlists yet.
                Hiding it until one existed meant the first playlist could only be
                made from the Playlists tab — so the answer to "save this song"
                was to leave the song, create a list, and come back and find it
                again.
              */}
              {onAddToPlaylist && (
                <>
                  {(onPlayNext || onQueue || onLike) && <DropdownMenuSeparator />}
                  <DropdownMenuLabel>Add to playlist</DropdownMenuLabel>
                  {onNewPlaylist && (
                    <DropdownMenuItem onSelect={onNewPlaylist} className="cursor-pointer">
                      <Plus aria-hidden className="size-3.5" />
                      <span>New playlist…</span>
                    </DropdownMenuItem>
                  )}
                  {(playlists ?? []).map((playlist) => (
                    <DropdownMenuItem
                      key={playlist.id}
                      onSelect={() => onAddToPlaylist(playlist.id)}
                      className="cursor-pointer"
                    >
                      <ListPlus aria-hidden className="size-3.5" />
                      <span className="min-w-0 flex-1 truncate">{playlist.name}</span>
                      {/* Whose list it is — these are shared with the room, so
                          the name alone does not say enough. */}
                      <span className="ml-2 shrink-0 text-[0.7rem] text-dusk">
                        {playlist.createdBy.name}
                      </span>
                    </DropdownMenuItem>
                  ))}
                </>
              )}

              {onRemove && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={onRemove}
                    className="cursor-pointer"
                    variant="destructive"
                  >
                    {removeLabel ?? 'Remove'}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  )
}

/** The round buttons in the hover strip over the cover. */
const quickButton =
  'grid size-7 place-items-center rounded-full text-chalk/80 outline-none transition-colors duration-150 hover:bg-white/10 hover:text-chalk focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-signal active:scale-90'

/** The shared grid every collection of cards sits in. */
export function TrackGrid({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-6 pb-6 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {children}
    </div>
  )
}
