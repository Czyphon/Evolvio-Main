import Link from 'next/link'

/** For steps that need something an earlier step hasn't produced yet. */
export const NotYet = ({ title, text, href, action }: { title: string; text: string; href: string; action: string }) => (
  <div className="empty"><h2 className="head">{title}</h2><p>{text}</p><Link className="button primary" href={href}>{action}</Link></div>
)
/** Points at the step after this one. */
export const NextStep = ({ text, href, action }: { text: string; href: string; action: string }) => (
  <div className="next"><p>{text}</p><Link className="button primary" href={href}>{action}</Link></div>
)
