# Boses Bantay project migration guide

Use this when moving the Web Admin and chatbot to another checkout or machine. The local stack reads its shared settings from one ignored env file. Never commit its filled-in contents.

## Project folders

- **Web Admin repo:** `C:\Users\Paul Braganza\OneDrive\Documents\ChatGPT\NEW BOSES BANTAY\BosesBantay-Web-Admin`
- **Mobile app:** `C:\Users\Paul Braganza\Downloads\BOSES BANTAY\boses-bantay-mobile`
- **Chatbot / RAG backend:** `<mobile app>\services\chatbot\rag-bot`
- **Web Admin document adapter:** `<Web Admin repo>\services\document-admin`
- **Shared local configuration:** `C:\Users\Paul Braganza\Downloads\BOSES BANTAY\.env`

The Web Admin adapter uses Python from `rag-bot\.venv`. Set `BOSES_RAG_ROOT` if the chatbot folder moved. Set `BOSES_BANTAY_ENV_FILE` if the shared `.env` moved.

## Shared endpoint and key file

- **Active file:** `C:\Users\Paul Braganza\Downloads\BOSES BANTAY\.env`
- **Safe template:** [`local-stack.env.example`](local-stack.env.example)
- **Supabase:** `BB_SUPABASE_URL`, `BB_SUPABASE_ANON_KEY`, `BB_SUPABASE_SERVICE_ROLE_KEY`
- **Hosted chat Worker:** `BB_CHAT_API_URL`, `BB_CHAT_API_KEY`
- **Mobile legacy RAG / voice gateway:** `BB_MOBILE_API_URL`, `BB_MOBILE_API_KEY`
- **Transcription:** `BB_WHISPER_API_URL`, `BB_WHISPER_API_KEY`
- **Local services:** `BB_OLLAMA_HOST`, `BB_WHISPER_SERVICE_DIR`, `BB_WHISPER_PYTHON`, `BB_VOICE_UPSTREAM_URL`, `BB_VOICE_UPSTREAM_API_KEY`
- **Read-only Web Admin status link:** `BB_MOBILE_API_URL`, `BB_WEB_ADMIN_ORIGINS`; hosted builds may set `VITE_LOCAL_STATUS_ENDPOINT`

The Cloudflare Worker URL for chat is kept separate from the ngrok mobile/voice endpoint. The mobile app uses the hosted chat Worker when its config is present; transcription continues to use the voice endpoint. An ngrok URL only responds while its tunnel and upstream service are running.

The service-role key is privileged and stays server-side. The local loader maps it only into the Python backend process; it must never be named `VITE_*` or `EXPO_PUBLIC_*`. The Supabase anon/publishable key and mobile chat app key are client-visible gates, not user authentication. Laptop status is read-only and uses a configurable public HTTPS endpoint; it has no shared connection key and cannot start or stop services.

The old ignored Web Admin `.env.local`, mobile `.env`, and `rag-bot\.env` are compatibility placeholders; maintain values in the shared file. A Vercel build cannot read this computer's local `.env`: set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in Vercel's environment settings. A hosted backend needs its own server-only secret settings; do not configure service-role credentials as Vite variables.

## Dependencies

### Web Admin

`package.json` and `package-lock.json` declare Node packages. Run `npm ci`, then `npm run dev` or `npm run build`.

### Chatbot and document adapter

`<rag-bot>\requirements.txt` pins Python dependencies. Recreate the local `.venv` instead of copying it:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Ollama is installed separately and needs `qwen3:8b` and `nomic-embed-text` for the local RAG backend. The hosted Cloudflare chatbot does not use the laptop's Ollama process.

## Database / knowledge-base move

- Chatbot schema: `<rag-bot>\schema.sql` and `<rag-bot>\verify_schema.sql`.
- Source files to index: `<rag-bot>\docs`.
- Indexed chunks live in Supabase `rag_documents`; apply and verify schema for a new Supabase project, then re-index source documents there.
- Web Admin SQL files/migrations are under `<Web Admin repo>\supabase` and the repo root. Review them for the target project before applying; do not blindly rerun role, permission, or RLS scripts.

## Transfer steps

1. Clone the Web Admin and mobile app repositories; install Node and Python dependencies from their lock/requirements files.
2. Copy [`local-stack.env.example`](local-stack.env.example) to `Downloads\BOSES BANTAY\.env`; fill it locally, never in chat or Git.
3. For a different Supabase project, create a new server-side service-role key there. Do not reuse a privileged key from another project.
4. Use a stable hosted endpoint for chat. Keep Whisper/transcription separate; ngrok depends on the laptop and active tunnel.
5. Set `BOSES_BANTAY_ENV_FILE` and `BOSES_RAG_ROOT` if the paths differ from defaults.
6. Apply required database migrations and re-index documents if the destination database is new.
7. Configure Vercel and EAS environment variables separately for hosted builds. Local `.env` files do not deploy with the code.

## Related setup guides

- Web Admin: [`README.md`](../README.md)
- Document Management: [`document-management.md`](document-management.md)
- Chatbot configuration: [`chatbot-configuration.md`](chatbot-configuration.md)
- Mobile chatbot README: `C:\Users\Paul Braganza\Downloads\BOSES BANTAY\boses-bantay-mobile\services\chatbot\README.md`
- Python RAG README: `C:\Users\Paul Braganza\Downloads\BOSES BANTAY\boses-bantay-mobile\services\chatbot\rag-bot\README.md`

## Laptop service controls and hosted status

The desktop app at `<mobile app>\services\chatbot\rag-bot\open_controls.py` owns local start/stop controls and setup checks. It starts the public tunnel to port 8503 and records the active public URL in `BB_MOBILE_API_URL` and `BB_WHISPER_API_URL`; application source does not assume a particular ngrok hostname. ngrok automatically chooses the account’s assigned dev domain, which remains stable across tunnel restarts. A different ngrok account has a different assigned domain.

For read-only status from the hosted Web Admin, start the local gateway and tunnel. Local builds use `BB_MOBILE_API_URL` from the shared environment file by default. Set the public `VITE_LOCAL_STATUS_ENDPOINT` value in Vercel once to the ngrok account dev URL, or save it in a Web Admin browser. The endpoint validates a signed-in Web Admin staff session with Supabase; it does not use a manually copied connection key. No laptop `.env` or Supabase service-role key is sent to Vercel. The laptop, upstream services, and tunnel must remain online for laptop-hosted status and transcription to work; the hosted Cloudflare chatbot remains available independently.

The site itself is reachable from anywhere when deployed to Vercel. A laptop tunnel is not a permanent 24/7 backend: the laptop, internet connection, and local services must remain on. If moving to another ngrok account, update Vercel’s `VITE_LOCAL_STATUS_ENDPOINT` and EAS’s `EXPO_PUBLIC_RAG_API_URL` / `EXPO_PUBLIC_WHISPER_API_URL` before rebuilding the mobile app. For uninterrupted transcription regardless of laptop/tunnel availability, host the transcription service on an always-on server.
