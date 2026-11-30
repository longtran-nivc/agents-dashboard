import html from '../content/architecture.html?raw';

/** Static, trusted content shipped with the app. */
export function Architecture() {
  return <div className="stackview"><div className="sv" dangerouslySetInnerHTML={{ __html: html }} /></div>;
}
