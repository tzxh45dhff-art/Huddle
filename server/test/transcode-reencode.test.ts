import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { toHls } from '../src/services/transcode.service.js'

const has = (args: string[]) => spawnSync('ffmpeg', args, { encoding: 'utf8' })
const encoders = has(['-hide_banner', '-encoders'])
const canMake = encoders.status === 0 && encoders.stdout.includes('libx265') && encoders.stdout.includes(' ac3 ')

test('an HEVC film with AC-3 sound is encoded to H.264 + AAC instead of being refused', { skip: !canMake }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'huddle-reencode-'))
  const source = path.join(dir, 'film.mp4')
  const made = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=440',
    '-t', '4', '-c:v', 'libx265', '-preset', 'ultrafast', '-tag:v', 'hvc1', '-c:a', 'ac3', source,
  ])
  assert.equal(made.status, 0)

  const out = path.join(dir, 'out')
  const { probed } = await toHls(source, out)
  assert.equal(probed.videoCodec, 'hevc')

  const master = await readFile(path.join(out, 'master.m3u8'), 'utf8')
  assert.match(master, /avc1\./, 'the picture is H.264, which browsers can play')
  assert.doesNotMatch(master, /hvc1|hev1/)
  assert.match(master, /mp4a\.40\.2/, 'the sound is AAC')
  assert.match(master, /RESOLUTION=854x480/, 'a lighter rung is still offered')
})
