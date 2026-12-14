# Private Romanian translator

Translates Romanian documents (pasted text, .docx, .pdf, .txt) into English **without sending personal data anywhere**.

1. **Hide**: in the browser, CNP numbers, ID card series, IBANs, emails, phone numbers, card numbers and any names you list are replaced with placeholders such as `[[CNP_1]]`.
2. **Translate**: only the masked text goes to this server, which forwards it to Claude (Opus 5.5) through the Anthropic API. Nothing is stored or logged.
3. **Restore**: the browser puts the real values back. You get the same format back: .docx → .docx (styles kept), .pdf → a clean new .pdf (original layout is not kept), .txt → .txt.

## Deploy on Render

1. Get an Anthropic API key at <https://console.anthropic.com> (Settings → API keys). Usage is billed to that account.
2. On <https://dashboard.render.com>: **New → Blueprint**, pick this repository. Render reads `render.yaml`.
3. When asked, fill in:
   - `ANTHROPIC_API_KEY`: your key.
   - `APP_PASSWORD`: a password you share with the people allowed to use the site.
4. Deploy. Open the `.onrender.com` link, enter the password in the side panel, translate.

Optional settings (Environment tab):

| Variable | Default | Meaning |
|---|---|---|
| `MODEL` | `claude-opus-5-5` | Use `claude-sonnet-5-5` for cheaper, faster translations. |
| `LIMIT_PER_HOUR` | `60` | Translation requests allowed per visitor per hour. |

The free Render plan sleeps after 15 minutes without visits, so the first load after that takes about a minute.

## Run locally

```
ANTHROPIC_API_KEY=sk-ant-... APP_PASSWORD=secret node server.js
```

Then open <http://localhost:3000>. No dependencies to install (Node 18 or newer).

## Limits

- Names are only hidden if you list them. Text inside images or scanned PDFs is not read.
- Machine translation is not a certified translation.

## Credits

`public/fonts/Inter-Regular.ttf` is Inter by Rasmus Andersson, under the SIL Open Font License 1.1. It is used for PDF export so Romanian letters (ă, â, î, ș, ț) print correctly.
