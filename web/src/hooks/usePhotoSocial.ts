import { useCallback, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { PhotoSocial } from '@platen/shared';
import { api } from '../lib/api';

const socialKey = (albumId: string, assetId: string) => ['photo-social', albumId, assetId] as const;

/** What people made of a photo in a shared album, and the ways to add to it. */
export function usePhotoSocial(albumId: string | undefined, assetId: string | undefined, neighbours: (string | undefined)[]) {
  const queryClient = useQueryClient();
  const enabled = Boolean(albumId && assetId);

  const { data: social, isError } = useQuery({
    queryKey: socialKey(albumId ?? '', assetId ?? ''),
    queryFn: () => api.photoSocial(albumId!, assetId!),
    enabled,
  });

  // The photos either side too, so what was said about them is there as they come.
  const near = neighbours.filter(Boolean).join(' ');
  useEffect(() => {
    if (!albumId || !near) return;
    const timer = setTimeout(() => {
      for (const id of near.split(' ')) {
        void queryClient.prefetchQuery({ queryKey: socialKey(albumId, id), queryFn: () => api.photoSocial(albumId, id) });
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [albumId, near, queryClient]);

  const edit = useCallback(
    (change: (social: PhotoSocial) => PhotoSocial) => {
      if (!albumId || !assetId) return;
      queryClient.setQueryData<PhotoSocial>(socialKey(albumId, assetId), (current) => (current ? change(current) : current));
      // The album's feed shows comments too.
      void queryClient.invalidateQueries({ queryKey: ['album-activity', albumId], refetchType: 'active' });
    },
    [queryClient, albumId, assetId],
  );

  const react = useCallback(
    async (emoji: string) => {
      if (!albumId || !assetId) return;
      const mine = social?.reactions.find((reaction) => reaction.mine)?.emoji;
      const reactions = await api.react(albumId, assetId, mine === emoji ? null : emoji);
      edit((current) => ({ ...current, reactions }));
    },
    [albumId, assetId, social, edit],
  );
  const comment = useCallback(
    async (body: string) => {
      if (!albumId || !assetId) return;
      const said = await api.comment(albumId, body, assetId);
      edit((current) => ({ ...current, comments: [...current.comments, said] }));
    },
    [albumId, assetId, edit],
  );
  const removeComment = useCallback(
    async (id: string) => {
      if (!albumId) return;
      await api.deleteComment(albumId, id);
      edit((current) => ({ ...current, comments: current.comments.filter((one) => one.id !== id) }));
    },
    [albumId, edit],
  );

  return { social: enabled ? social : undefined, isError, react, comment, removeComment };
}
