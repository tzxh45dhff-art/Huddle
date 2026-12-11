import { Link } from 'react-router-dom'

/** Any address the app doesn't have. */
export function NotFoundPage() {
  return (
    <main className="grid min-h-svh place-items-center px-6 text-center">
      <div>
        <p className="font-display text-[clamp(4rem,18vw,8rem)] font-semibold leading-none tracking-[-0.04em] text-signal-bright">404</p>
        <h1 className="mt-4 font-display text-[1.5rem] font-semibold text-chalk">There’s no room at this address.</h1>
        <p className="mt-2 text-[0.95rem] text-mist">The link may be mistyped, or the page has moved.</p>
        <Link
          to="/"
          className="mt-7 inline-block rounded-full bg-chalk px-6 py-3 text-[0.9rem] font-semibold text-void outline-none transition-transform hover:scale-[1.03] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal"
        >
          Back to the start
        </Link>
      </div>
    </main>
  )
}
