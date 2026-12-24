<script>
  import { buildJob } from './lib/protocol.js'
  import { pick, connect, isSupported } from './lib/printer.js'
  import { imageCanvas, textCanvas, toBits, drawBits } from './lib/image.js'
  import { texts, initialLang } from './lib/i18n.js'

  // Reading or writing localStorage throws when the browser blocks it: go on without remembering.
  const load = (key) => {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  }
  const save = (key, value) => {
    try {
      localStorage.setItem(key, value)
    } catch {}
  }

  const startLang = initialLang(load('lang'), navigator.language)
  let lang = $state(startLang)
  const t = $derived(texts[lang])

  let printer = $state(null)
  // Device picked in this tab: reconnecting it needs no chooser. The name survives reloads.
  let device = $state.raw(null)
  let savedName = $state(load('printerName'))
  let busy = $state(false)
  let connecting = $state(false)
  let dragging = $state(false)
  let progress = $state(0)
  let logLines = $state([])

  let mode = $state('image')
  let img = $state.raw(null)
  // Only the starting text: changing the language must not touch what the user typed.
  let text = $state(texts[startLang].sampleText)
  let size = $state(32)
  let bold = $state(false)
  let align = $state('left')
  let dither = $state(true)
  let brightness = $state(0)
  // 0..200. Drives both density (F2) and energy (AF): the app changes both per level, and the
  // MX10 showed no change with F2 alone. 130 is close to the app's text "middle" (F2 130, AF 15000).
  let darkness = $state(130)
  let rotate = $state(0)
  let scale = $state(100)
  let place = $state('center')
  let chunkSize = $state(50)
  let delayMs = $state(30)

  let preview
  let result = $state.raw(null)

  // Entries are functions of the texts, so old lines follow a language change.
  const log = (line) => (logLines = [...logLines.slice(-30), line])
  // Our own errors carry a text key. Browser errors only have their message.
  const reason = (e, t) => t[e.key] ?? e.message

  $effect(() => {
    document.documentElement.lang = lang
    document.title = t.title
  })

  $effect(() => {
    const source = mode === 'image' ? img && imageCanvas(img, { rotate, scale, align: place }) : text && textCanvas(text, { size: Math.min(120, Math.max(12, size || 32)), bold, align })
    if (!source) {
      // Nothing to print: drop the old result so the print button can't send stale content.
      preview.height = 1
      result = null
      return
    }
    // Dithering makes text edges grainy, so text uses a plain threshold.
    // Draw from a local: reading `result` here would make the effect depend on what it writes.
    const bits = toBits(source, { dither: mode === 'image' && dither, brightness })
    drawBits(preview, bits)
    result = bits
  })

  async function onConnect(other = false) {
    connecting = true
    try {
      if (other || !device) device = await pick(other ? undefined : savedName)
      printer = await connect(device, { log, onDisconnect: () => ((printer = null), log((t) => t.disconnected)) })
      savedName = device.name
      save('printerName', device.name)
    } catch (e) {
      log((t) => t.connectError(reason(e, t)))
    } finally {
      connecting = false
    }
  }

  async function loadFile(file) {
    if (!file?.type.startsWith('image/')) return
    try {
      img = await createImageBitmap(file)
      mode = 'image'
    } catch {
      log((t) => t.imageError(file.name))
    }
  }

  async function onPrint() {
    if (!result) return
    busy = true
    progress = 0
    try {
      // 0 -> 6000, 130 -> 15100, 200 -> 20000 (the app's max).
      const energy = 6000 + darkness * 70
      const job = buildJob(result.bits, result.height, { density: darkness, energy })
      const args = [result.height, job.length, darkness, energy]
      log((t) => t.sending(...args))
      await printer.send(job, { chunkSize, delayMs, onProgress: (p) => (progress = p) })
      log((t) => t.sent)
    } catch (e) {
      log((t) => t.printError(reason(e, t)))
    } finally {
      busy = false
    }
  }
</script>

<svelte:window onpaste={(e) => loadFile(e.clipboardData?.files[0])} />

<header>
  <div class="brand">
    <img src="/favicon.svg" alt="" width="32" height="32" />
    <div>
      <h1>mxprint</h1>
      <p>{t.tagline}</p>
    </div>
  </div>

  <div class="connection">
    <div class="segmented lang" role="radiogroup" aria-label={t.language}>
      {#each [['es', 'Español'], ['en', 'English']] as [value, name]}
        <label class:active={lang === value}>
          <input type="radio" name="lang" bind:group={lang} {value} aria-label={name} lang={value} onchange={() => save('lang', value)} />
          {value.toUpperCase()}
        </label>
      {/each}
    </div>
    {#if printer}
      <span class="status on"><i></i>{printer.name}</span>
      <button class="ghost" onclick={() => printer.disconnect()}>{t.disconnect}</button>
    {:else if savedName}
      <button class="ghost" onclick={() => onConnect(true)} disabled={!isSupported() || connecting}>{t.other}</button>
      <button class="primary" onclick={() => onConnect()} disabled={!isSupported() || connecting}>
        {connecting ? t.connecting : device ? t.reconnectTo(savedName) : t.connectTo(savedName)}
      </button>
    {:else}
      <button class="primary" onclick={() => onConnect(true)} disabled={!isSupported() || connecting}>
        {connecting ? t.connecting : t.connect}
      </button>
    {/if}
  </div>
</header>

{#if !isSupported()}
  <p class="warn">{t.unsupported}</p>
{/if}

<main>
  <section class="card controls">
    <div class="tabs" role="radiogroup" aria-label={t.whatToPrint}>
      <label class:active={mode === 'image'}><input type="radio" bind:group={mode} value="image" /> {t.image}</label>
      <label class:active={mode === 'text'}><input type="radio" bind:group={mode} value="text" /> {t.text}</label>
    </div>

    {#if mode === 'image'}
      <label
        class="drop"
        class:over={dragging}
        ondragover={(e) => (e.preventDefault(), (dragging = true))}
        ondragleave={() => (dragging = false)}
        ondrop={(e) => (e.preventDefault(), (dragging = false), loadFile(e.dataTransfer?.files[0]))}
      >
        <input type="file" accept="image/*" onchange={(e) => loadFile(e.currentTarget.files[0])} />
        <b>{img ? t.changeImage : t.chooseImage}</b>
        <span>{t.dropHint}</span>
      </label>

      <div class="field">
        <span>{t.size} <output>{scale}%</output></span>
        <input type="range" min="10" max="100" bind:value={scale} />
      </div>
      <div class="field inline">
        <div class="segmented" role="radiogroup" aria-label={t.position}>
          {#each ['left', 'center', 'right'] as value}
            <label class:active={place === value}><input type="radio" bind:group={place} {value} />{t[value]}</label>
          {/each}
        </div>
        <button class="ghost" onclick={() => (rotate = (rotate + 90) % 360)}>↻ {t.rotate}</button>
      </div>
      <label class="check"><input type="checkbox" bind:checked={dither} /> {t.dither} <small>{t.ditherHint}</small></label>
    {:else}
      <textarea rows="5" bind:value={text} placeholder={t.placeholder}></textarea>
      <div class="field">
        <span>{t.fontSize} <output>{size}px</output></span>
        <input type="range" min="12" max="120" bind:value={size} />
      </div>
      <div class="field inline">
        <div class="segmented" role="radiogroup" aria-label={t.alignment}>
          {#each ['left', 'center', 'right'] as value}
            <label class:active={align === value}><input type="radio" bind:group={align} {value} />{t[value]}</label>
          {/each}
        </div>
        <label class="check"><input type="checkbox" bind:checked={bold} /> {t.bold}</label>
      </div>
    {/if}

    <hr />

    <div class="field">
      <span>{t.brightness} <output>{brightness > 0 ? '+' : ''}{brightness}</output></span>
      <input type="range" min="-100" max="100" bind:value={brightness} />
    </div>
    <div class="field">
      <span>{t.darkness} <output>{darkness}</output></span>
      <input type="range" min="0" max="200" step="10" bind:value={darkness} />
    </div>

    <details>
      <summary>{t.advanced}</summary>
      <div class="field">
        <span>{t.chunkSize}</span>
        <select bind:value={chunkSize}>
          <option value={20}>20 {t.chunkSlow}</option>
          <option value={50}>50 {t.chunkDefault}</option>
          <option value={100}>100</option>
          <option value={180}>180</option>
        </select>
      </div>
      <div class="field">
        <span>{t.delay} <output>{delayMs} ms</output></span>
        <input type="range" min="0" max="200" step="5" bind:value={delayMs} />
      </div>
      {#if logLines.length}<pre class="log">{logLines.map((line) => line(t)).join('\n')}</pre>{/if}
    </details>
  </section>

  <section class="output">
    <div class="printer">
      <div class="slot"></div>
      <!-- 57 mm paper, 48 mm (384 dots) printable in the middle. -->
      <div class="paper" class:empty={!result}>
        <canvas bind:this={preview} class="preview" width="384" height="1"></canvas>
        {#if !result}<p>{mode === 'image' ? t.emptyImage : t.emptyText}</p>{/if}
      </div>
    </div>

    <button class="primary print" onclick={onPrint} disabled={!printer || busy || !result}>
      {#if busy}
        {t.printing} {Math.round(progress * 100)}%
        <span class="bar" style:width="{progress * 100}%"></span>
      {:else}
        {t.print}{#if result}<small>{t.paperLength(Math.max(1, Math.round(result.height / 8)))}</small>{/if}
      {/if}
    </button>
    {#if !printer && result}<p class="hint">{t.connectFirst}</p>{/if}
    {#if logLines.length}<p class="hint">{logLines.at(-1)(t)}</p>{/if}
  </section>
</main>
