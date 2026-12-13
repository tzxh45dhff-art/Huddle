import { prisma } from './prisma.js'

/** Every queue read returns items in this shape. */
const queueSelect = {
  id: true,
  source: true,
  ref: true,
  title: true,
  duration: true,
  thumbnail: true,
  position: true,
  addedBy: { select: { id: true, name: true } },
} as const

export function listQueue(roomId: string) {
  return prisma.queueItem.findMany({
    where: { roomId },
    orderBy: { position: 'asc' },
    select: queueSelect,
  })
}

export async function addToQueue(input: {
  roomId: string
  addedById: string
  source: string
  ref: string
  title: string
  duration: number | null
  thumbnail: string | null
}) {
  /* Append. Taking max+1 rather than a count keeps the ordering stable after
     removals, which leave gaps in `position`. */
  const last = await prisma.queueItem.findFirst({
    where: { roomId: input.roomId },
    orderBy: { position: 'desc' },
    select: { position: true },
  })

  return prisma.queueItem.create({
    data: { ...input, position: (last?.position ?? -1) + 1 },
    select: queueSelect,
  })
}

type NewQueueItem = Parameters<typeof addToQueue>[0]

/**
 * Put something directly after what is playing — "play next".
 *
 * The rows behind it shift down one place, and when nothing is playing (or the
 * playing item is no longer in the queue) it goes to the very front.
 */
export async function addToQueueNext(input: NewQueueItem, afterId: string | null) {
  const anchor = afterId
    ? await prisma.queueItem.findFirst({ where: { id: afterId, roomId: input.roomId }, select: { position: true } })
    : null
  const first = anchor
    ? null
    : await prisma.queueItem.findFirst({ where: { roomId: input.roomId }, orderBy: { position: 'asc' }, select: { position: true } })
  const position = anchor ? anchor.position + 1 : (first?.position ?? 1) - 1

  /* Only an insert in the middle has anything to shift; at the front the new
     row simply takes the place before the first. */
  if (!anchor) return prisma.queueItem.create({ data: { ...input, position }, select: queueSelect })

  const [, created] = await prisma.$transaction([
    prisma.queueItem.updateMany({
      where: { roomId: input.roomId, position: { gte: position } },
      data: { position: { increment: 1 } },
    }),
    prisma.queueItem.create({ data: { ...input, position }, select: queueSelect }),
  ])
  return created
}

/**
 * The queue is what is coming up, not what has been.
 *
 * Called when playback moves on: whatever was playing leaves, and so does
 * anything that sat ahead of the new item and was skipped over by choosing it.
 * `upcomingId` is null when the queue has run out, and then only the finished
 * item goes.
 */
export async function retirePlayed(roomId: string, previousId: string | null, upcomingId: string | null) {
  const upcoming = upcomingId
    ? await prisma.queueItem.findFirst({ where: { id: upcomingId, roomId }, select: { position: true } })
    : null
  if (upcoming) {
    await prisma.queueItem.deleteMany({ where: { roomId, position: { lt: upcoming.position } } })
  }
  if (previousId && previousId !== upcomingId) {
    await prisma.queueItem.deleteMany({ where: { id: previousId, roomId } })
  }
}

export function removeFromQueue(roomId: string, id: string) {
  // Scoped by room so an id from another room can't be used to delete across it.
  return prisma.queueItem.deleteMany({ where: { id, roomId } })
}

export function clearQueue(roomId: string) {
  return prisma.queueItem.deleteMany({ where: { roomId } })
}

/**
 * Rewrite the order from a list of ids.
 *
 * Ids not belonging to the room are dropped rather than trusted, and anything
 * the caller forgot keeps its relative place at the end — a reorder should
 * never silently delete a row.
 */
export async function reorderQueue(roomId: string, ids: string[]) {
  const existing = await prisma.queueItem.findMany({
    where: { roomId },
    orderBy: { position: 'asc' },
    select: { id: true },
  })

  const known = new Set(existing.map((item) => item.id))
  const ordered = ids.filter((id) => known.has(id))
  for (const item of existing) {
    if (!ordered.includes(item.id)) ordered.push(item.id)
  }

  await prisma.$transaction(
    ordered.map((id, index) =>
      prisma.queueItem.update({ where: { id }, data: { position: index } }),
    ),
  )

  return listQueue(roomId)
}

export function findQueueItem(roomId: string, id: string) {
  return prisma.queueItem.findFirst({ where: { id, roomId }, select: queueSelect })
}

/** The item after `afterId`, or the first one when nothing is playing. */
export async function nextInQueue(roomId: string, afterId: string | null) {
  const items = await listQueue(roomId)
  if (items.length === 0) return null
  if (!afterId) return items[0] ?? null

  const index = items.findIndex((item) => item.id === afterId)
  if (index === -1) return items[0] ?? null
  return items[index + 1] ?? null
}
