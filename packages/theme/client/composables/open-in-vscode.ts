import { withBase } from 'vitepress'
import { OPEN_IN_VSCODE_ENDPOINT } from '../../src/plugins/open-in-vscode/endpoint.ts'

/**
 * Opens a file in the VSCode window that runs the dev server (see `OPEN_IN_VSCODE_ENDPOINT`):
 * the source file of a page (`file`) or the local file of a GitHub source link (`url`).
 */
export async function openInVSCode(body: { file: string } | { url: string }) {
  try {
    const response = await fetch(withBase(OPEN_IN_VSCODE_ENDPOINT), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw new Error(await response.text())
    return true
  } catch (error) {
    console.error('Failed to open the file in VSCode:', error)
    return false
  }
}

// In an integrated terminal of VSCode, a plain click on the source link of an API entry opens
// the file of the local checkout; a click with a modifier key still opens GitHub, and so does
// a link without a local file.
if (__VSCODE_TERMINAL__ && typeof document !== 'undefined') {
  document.addEventListener('click', async (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a.api-source')
    if (!link) return
    event.preventDefault()
    if (!await openInVSCode({ url: link.href })) window.open(link.href, '_blank', 'noreferrer')
  })
}
