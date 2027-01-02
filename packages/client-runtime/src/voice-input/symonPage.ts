// The page's own inline code may run; nothing it names on the network loads.
const PAGE_POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:";

const HEAD =
  `<meta http-equiv="Content-Security-Policy" content="${PAGE_POLICY}">` +
  `<meta name="viewport" content="width=device-width, initial-scale=1">`;

/** The document to show for a page Symon sent (base64 HTML), with the network shut off. */
export function symonPageHtml(base64: string): string {
  const html = new TextDecoder().decode(
    Uint8Array.from(atob(base64), (character) => character.charCodeAt(0)),
  );
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? "";
  return doctype + HEAD + html.slice(doctype.length);
}
