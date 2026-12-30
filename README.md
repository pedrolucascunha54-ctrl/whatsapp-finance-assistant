# whatsapp-finance-assistant

A personal and small-business finance assistant that works inside WhatsApp, built with Claude Code.

*Assistente financeiro no WhatsApp: anota gastos e entradas por texto, áudio ou foto, e lembra das
contas a pagar. Código e telas em português.*

## What it does

- Records income and expenses from text, voice messages, and photos or PDFs of receipts
- Uses Claude with a fixed output schema for type, amount, category and date
- Keeps personal and business money separate
- Reminds you the day before a bill is due and again on the day
- Includes a phone-friendly dashboard with login by WhatsApp code
- Isolates each account's data, with tests for that isolation

## Run the tests

```bash
npm install
npm test
```

Node.js 20+. The tests send no messages and need no API key.

## Structure

`server.js` receives messages, `src/robo.js` decides the reply, `src/interpretar.js` understands plain
text without AI, `src/ia.js` reads images and transcripts with Claude, and `painel/` is the dashboard.
A real installation needs an Anthropic API key and an Evolution API server.
