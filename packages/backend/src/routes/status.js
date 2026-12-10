import { Router } from 'express'
import { spawn } from 'child_process'
import { parseVersion } from '../services/clamav.js'

const router = Router()

// Use where.exe to check PATH presence — avoids running the tool (clamd hangs on --version)
function toolInPath(name) {
  return new Promise((resolve) => {
    const proc = spawn('where.exe', [name], { shell: false, windowsHide: true })
    proc.on('close', (code) => resolve(code === 0))
    proc.on('error', () => resolve(false))
  })
}

// Windows NTSTATUS codes arrive in Node as unsigned exit codes
const NTSTATUS_MESSAGES = {
  0xC0000135: 'falta una DLL (STATUS_DLL_NOT_FOUND). Repara "Microsoft Visual C++ 2015-2022 Redistributable (x64)" o reinstala ClamAV',
  0xC000007B: 'una DLL es incompatible (STATUS_INVALID_IMAGE_FORMAT). Reinstala ClamAV',
  0xC0000005: 'el proceso falló (STATUS_ACCESS_VIOLATION)'
}

function describeRunFailure(code, signal, output) {
  const prefix = 'clamscan está en el PATH pero no se pudo ejecutar'
  if (code === null) return `${prefix}: terminado por la señal ${signal}`
  const unsigned = code >>> 0
  const known = NTSTATUS_MESSAGES[unsigned]
  if (known) return `${prefix}: ${known}`
  const hex = unsigned > 0xFFFF ? ` (0x${unsigned.toString(16).toUpperCase()})` : ''
  const detail = output ? ` — ${output.split(/\r?\n/)[0]}` : ''
  return `${prefix}: código de salida ${code}${hex}${detail}`
}

router.get('/', async (req, res) => {
  try {
    const [hasClamscan, hasFreshclam, hasClamdscan, hasClamd] = await Promise.all([
      toolInPath('clamscan'),
      toolInPath('freshclam'),
      toolInPath('clamdscan'),
      toolInPath('clamd')
    ])

    const tools = { clamscan: hasClamscan, freshclam: hasFreshclam, clamdscan: hasClamdscan, clamd: hasClamd }

    if (!hasClamscan) {
      return res.json({ clamavInstalled: false, tools, error: 'clamscan no encontrado en el PATH del sistema' })
    }

    const { output, code, signal } = await new Promise((resolve, reject) => {
      const proc = spawn('clamscan', ['--version'], { shell: false, windowsHide: true })
      let out = ''
      proc.stdout.on('data', d => { out += d.toString() })
      proc.stderr.on('data', d => { out += d.toString() })
      proc.on('close', (code, signal) => resolve({ output: out.trim(), code, signal }))
      proc.on('error', reject)
    })

    const parsed = parseVersion(output)
    if (code !== 0 || !parsed) {
      // Found in PATH but it doesn't run (e.g. missing DLL) — report it instead of empty versions
      return res.json({
        clamavInstalled: true,
        clamavRunnable: false,
        tools,
        version: null,
        dbVersion: null,
        dbDate: null,
        error: describeRunFailure(code, signal, output)
      })
    }

    res.json({ clamavInstalled: true, clamavRunnable: true, tools, ...parsed })
  } catch {
    res.json({ clamavInstalled: false, tools: {}, error: 'clamscan no encontrado en el PATH del sistema' })
  }
})

export default router
