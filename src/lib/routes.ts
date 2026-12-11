/**
 * The dashboard's addresses.
 *
 *   /dashboard                      the hub, no room chosen
 *   /dashboard/:roomId              inside a room
 *   /dashboard/:roomId/:activity    inside a room, with Watch / Listen / Play / Study open
 *
 * Built in one place so a link, a button and the router can never disagree.
 */
export function dashboardPath(roomId?: string | null, activity?: string | null) {
  if (!roomId) return '/dashboard'
  const room = `/dashboard/${encodeURIComponent(roomId)}`
  return activity ? `${room}/${activity}` : room
}

/**
 * Links used to look like `/dashboard?room=abc&activity=watch`. People have
 * those bookmarked, so they are turned into the new form rather than broken.
 * Returns null when there is nothing old about the address.
 */
export function fromOldLink(search: string) {
  const params = new URLSearchParams(search)
  const roomId = params.get('room')
  if (!roomId) return null

  const path = dashboardPath(roomId, params.get('activity'))
  params.delete('room')
  params.delete('activity')
  const rest = params.toString()
  return rest ? `${path}?${rest}` : path
}
