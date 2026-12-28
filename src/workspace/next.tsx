import Link from 'next/link'

/** For steps that need something an earlier step hasn't produced yet. */
export const NotYet = ({ title, text, href, action }: { title: string; text: string; href: string; action: string }) => (
  <div className="empty"><h2>{title}</h2><p>{text}</p><Link className="button primary" href={href}>{action}</Link></div>
)
/** The end of a step, pointing at the one after it. */
export const NextStop = ({ text, href, action }: { text: string; href: string; action: string }) => (
  <div className="next-stop"><p>{text}</p><Link className="button primary" href={href}>{action}</Link></div>
)
