# Local Qwen command interpreter

Wayward World can optionally use Qwen to rewrite unclear player commands before the deterministic game resolver tries them. The model does **not** change the world or decide whether an action succeeds.

This first integration runs Qwen locally through [Ollama](https://ollama.com/). It is free to run after downloading the model, but it uses the computer's RAM/CPU/GPU. It is not a hosted AI service: each player who wants the feature needs Ollama and the model installed on the same computer as the browser.

## 1. Install Ollama and download Qwen

Install Ollama from https://ollama.com/download, then open a terminal and run:

```powershell
ollama pull qwen3.5:4b
```

The model download is approximately 3–4 GB. The exact download size can vary by quantization and model revision.

You can verify the model works with:

```powershell
ollama run qwen3.5:4b
```

Type a test message, then enter `/bye` to exit.

## 2. Allow Wayward World's website origin

The game is hosted at:

```text
https://madisondesignprojects-ship-it.github.io
```

Ollama allows local origins by default. Since the game page is hosted on GitHub Pages, add that exact origin to Ollama's `OLLAMA_ORIGINS` setting. Do not use `*`; that would allow every website you visit to send requests to your local Ollama server.

**Windows:** Quit Ollama from the system tray. Open Windows' Environment Variables settings and add a user variable:

- Name: `OLLAMA_ORIGINS`
- Value: `https://madisondesignprojects-ship-it.github.io,http://localhost:5173`

Then reopen Ollama. The localhost origin is included for local Vite development.

If you prefer to start Ollama from PowerShell for a temporary session, use:

```powershell
$env:OLLAMA_ORIGINS="https://madisondesignprojects-ship-it.github.io,http://localhost:5173"
ollama serve
```

**macOS/Linux:** Set the same `OLLAMA_ORIGINS` value in the environment used to launch the Ollama service, then restart Ollama. See Ollama's official FAQ for platform-specific instructions: https://docs.ollama.com/faq

## 3. Enable it in the game

1. Open Wayward World in a desktop browser on the same computer running Ollama.
2. Open **Menu → Settings**.
3. Turn on **Local Qwen AI**.

The game first tries its existing deterministic resolver. Only if that rejects the command does it ask local Qwen to clarify the wording and retry. If Ollama is unavailable, times out, or returns an uncertain interpretation, the original rejection is kept and the game continues normally.

## Important limitations

- The first AI-assisted command can take longer while the model loads.
- This local connection is intended for desktop browsers. Browser local-network permissions or HTTP/CORS restrictions may prevent some browsers from connecting to Ollama.
- The model runs on the computer opening the game. It will not make Qwen available to other players online.
- Do not expose Ollama's port 11434 to the public internet. It has no authentication by default.
- This integration is an initial interpreter layer. It improves wording recovery, but it does not yet make every game mechanic or every possible command available.
