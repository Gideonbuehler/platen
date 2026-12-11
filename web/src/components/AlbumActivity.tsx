import { useEffect, useMemo, useRef } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import type { ActivityPage, Album, Asset } from '@platen/shared';
import {
  buildFeed,
  clockTime,
  dayLabel,
  joinNames,
  MOSAIC_MAX,
  mosaicLines,
  nameOf,
  soloAspect,
  whatWasAdded,
  type AddedRow,
  type FeedRow,
} from '../lib/activityFeed';
import { api, assetPreviewUrl, assetThumbnailUrl } from '../lib/api';
import { thumbhashDataUrl } from '../lib/thumbhash';
import { Avatar, AvatarStack } from './Avatar';
import { Comment } from './Comment';
import { IconComment, IconPhotos, IconPlay, IconSpinner } from './Icons';
import { SayBox } from './SayBox';
import './AlbumActivity.css';

/** One-tap things to say, in the box until something is written. */
const QUICK = ['❤️', '😂', '👏'];

export const activityKey = (albumId: string) => ['album-activity', albumId] as const;

/**
 * What happened in a shared album, newest first, by day: the photos people
 * added, with what they said with them, what they said since, and who joined.
 *
 * The box to say something is at the top, where the new things are, and where
 * an iPhone's keyboard never covers it.
 *
 * mobile/src/components/AlbumActivity.tsx is the same on the phone.
 */
export function AlbumActivity({
  album,
  assets,
  self,
  onOpenPhoto,
}: {
  album: Album;
  /** The album's photos, to show the one a comment is about. */
  assets: Asset[];
  /** Your own account's id. */
  self: string | undefined;
  onOpenPhoto: (assetId: string, options?: { comments?: boolean }) => void;
}) {
  const queryClient = useQueryClient();
  const key = activityKey(album.id);
  const { data, isPending, isError, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam }) => api.albumActivity(album.id, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextBefore,
    // Someone may have said something since: look again when it is opened, and on coming back to it.
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  });
  const rows = useMemo(() => buildFeed(data?.pages.flatMap((page) => page.items) ?? []), [data]);
  const byId = useMemo(() => new Map(assets.map((asset) => [asset.id, asset])), [assets]);

  const edit = (change: (pages: ActivityPage[]) => ActivityPage[]) =>
    queryClient.setQueryData<InfiniteData<ActivityPage, string | null>>(key, (current) =>
      current ? { ...current, pages: change(current.pages) } : current,
    );

  const say = async (body: string) => {
    const comment = await api.comment(album.id, body);
    edit(([first, ...rest]) => [
      {
        nextBefore: first?.nextBefore ?? null,
        items: [
          {
            id: comment.id,
            kind: 'comment',
            user: comment.user,
            body: comment.body,
            assetId: null,
            assets: [],
            assetCount: 0,
            createdAt: comment.createdAt,
          },
          ...(first?.items ?? []),
        ],
      },
      ...rest,
    ]);
  };

  const remove = useMutation({
    mutationFn: (id: string) => api.deleteComment(album.id, id),
    onSuccess: (_result, id) => {
      edit((pages) => pages.map((page) => ({ ...page, items: page.items.filter((item) => item.id !== id) })));
      void queryClient.invalidateQueries({ queryKey: ['photo-social', album.id] });
    },
    onError: (error: unknown) => window.alert(error instanceof Error ? error.message : 'Could not delete it.'),
  });

  // Older entries come as the end of the list does.
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = end.current;
    if (!element || !hasNextPage || isFetchingNextPage) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) void fetchNextPage();
      },
      { rootMargin: '600px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const renderRow = (row: FeedRow) => {
    switch (row.type) {
      case 'day':
        return (
          <h2 key={row.id} className="activity-day">
            {dayLabel(row.createdAt)}
          </h2>
        );
      case 'joined': {
        const people = row.users.flatMap((user) => (user ? [user] : []));
        return (
          <div key={row.id} className="activity-entry activity-head">
            {people.length > 1 ? (
              <AvatarStack people={people} />
            ) : (
              <Avatar name={people[0]?.name} id={people[0]?.id} size={32} />
            )}
            <span>
              <span className="activity-name">{joinNames(row.users.map((user) => nameOf(user, self)))}</span> joined
            </span>
            <time className="activity-time" dateTime={row.createdAt}>
              {clockTime(row.createdAt)}
            </time>
          </div>
        );
      }
      case 'comment': {
        const about = row.assetId ? byId.get(row.assetId) : undefined;
        return (
          <div key={row.id} className="activity-entry">
            <Comment
              user={row.user}
              self={self}
              body={row.body}
              when={clockTime(row.createdAt)}
              onDelete={row.user?.id === self || album.ownerId === self ? () => remove.mutate(row.id) : undefined}
              onOpen={about ? () => onOpenPhoto(about.id, { comments: true }) : undefined}
            >
              {about && (
                <button
                  type="button"
                  className="comment-about"
                  aria-label="Open the photo"
                  style={{ backgroundImage: placeholder(about) }}
                >
                  <img src={assetThumbnailUrl(about.id, about.updatedAt)} alt="" loading="lazy" />
                </button>
              )}
            </Comment>
          </div>
        );
      }
      case 'added':
        return (
          <article key={row.id} className="activity-entry">
            <header className="activity-head">
              <Avatar name={row.user?.name} id={row.user?.id} size={32} />
              <span>
                <span className="activity-name">{nameOf(row.user, self)}</span> added{' '}
                {whatWasAdded(row.assets, row.count)}
              </span>
              <time className="activity-time" dateTime={row.createdAt}>
                {clockTime(row.createdAt)}
              </time>
            </header>
            {row.caption && <p className="activity-said">{row.caption}</p>}
            <Mosaic post={row} onOpen={onOpenPhoto} />
          </article>
        );
    }
  };

  return (
    <section className="activity" aria-label="Activity">
      <div className="activity-composer">
        <SayBox placeholder="Say something…" label="Say something to everyone in this album" quick={QUICK} onSend={say} />
      </div>

      {isPending ? (
        <Loading />
      ) : isError && rows.length === 0 ? (
        <div className="activity-message" role="alert">
          <span className="activity-message-icon">
            <IconComment size={26} />
          </span>
          <h2>Could not load the activity</h2>
          <p>Check the connection to your server.</p>
          <button type="button" className="btn btn-secondary" onClick={() => void refetch()}>
            Try again
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="activity-message">
          <span className="activity-message-icon">
            <IconPhotos size={26} />
          </span>
          <h2>Nothing here yet</h2>
          <p>The photos people add, and what they say about them, show up here.</p>
        </div>
      ) : (
        rows.map(renderRow)
      )}

      {hasNextPage && (
        <div ref={end} className="activity-older">
          <IconSpinner size={20} />
        </div>
      )}
    </section>
  );
}

const placeholder = (asset: Asset): string | undefined => {
  const url = thumbhashDataUrl(asset.thumbhash);
  return url ? `url(${url})` : undefined;
};

/** A post's photos, edge to edge in one rounded block; clicking one opens it. */
function Mosaic({ post, onOpen }: { post: AddedRow; onOpen: (assetId: string) => void }) {
  const shown = post.assets.slice(0, MOSAIC_MAX);
  const extra = post.count - shown.length;
  const lines: { perLine: number; assets: Asset[] }[] = [];
  let next = 0;
  for (const perLine of mosaicLines(shown.length)) {
    lines.push({ perLine, assets: shown.slice(next, next + perLine) });
    next += perLine;
  }
  return (
    <div className="activity-mosaic">
      {lines.map(({ perLine, assets }) => (
        <div key={assets[0]!.id} className="activity-line">
          {assets.map((asset) => {
            const more = extra > 0 && asset === shown[shown.length - 1];
            return (
              <button
                key={asset.id}
                type="button"
                className="activity-tile"
                style={{
                  aspectRatio: shown.length === 1 ? soloAspect(asset) : perLine === 1 ? 16 / 10 : 1,
                  backgroundImage: placeholder(asset),
                }}
                onClick={() => onOpen(asset.id)}
                aria-label={more ? `Photo, and ${extra} more` : asset.type === 'video' ? 'Video' : 'Photo'}
              >
                {/* At half the width or more, a thumbnail is too soft. */}
                <img
                  src={perLine < 3 ? assetPreviewUrl(asset.id, asset.updatedAt) : assetThumbnailUrl(asset.id, asset.updatedAt)}
                  alt=""
                  loading="lazy"
                  draggable={false}
                  onError={(event) => {
                    event.currentTarget.style.visibility = 'hidden';
                  }}
                />
                {asset.type === 'video' && !more && (
                  <span className="activity-play">
                    <IconPlay size={14} />
                  </span>
                )}
                {more && <span className="activity-more">+{extra}</span>}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function Loading() {
  return (
    <div className="activity-loading" role="status" aria-label="Loading the activity">
      {['4 / 3', '2 / 1'].map((aspectRatio) => (
        <div key={aspectRatio} className="activity-entry">
          <div className="activity-head">
            <div className="activity-bone is-avatar" />
            <div className="activity-bone is-line" />
          </div>
          <div className="activity-bone is-photos" style={{ aspectRatio }} />
        </div>
      ))}
    </div>
  );
}
