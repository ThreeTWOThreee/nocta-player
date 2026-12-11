import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  isFeedbackPair,
  isLoopbackInput,
  isVirtualCableOutput,
  pickRecommendedMic,
  pickRecommendedOutput,
  sortSoundpadOutputs,
  type AudioDeviceOption
} from '../src/shared/soundpad.ts'

const out = (deviceId: string, label: string): AudioDeviceOption => ({ deviceId, label, kind: 'audiooutput' })
const mic = (deviceId: string, label: string): AudioDeviceOption => ({ deviceId, label, kind: 'audioinput' })

test('soundpad: распознаёт популярные виртуальные кабели и сортирует их первыми', () => {
  assert.equal(isVirtualCableOutput('CABLE Input (VB-Audio Virtual Cable)'), true)
  assert.equal(isVirtualCableOutput('VoiceMeeter Input (VB-Audio VoiceMeeter VAIO)'), true)
  assert.equal(isVirtualCableOutput('SteelSeries Sonar - Microphone (SteelSeries Sonar Virtual Audio Device)'), true)
  assert.equal(isVirtualCableOutput('Линия (HitPaw Virtual Audio)'), false)
  assert.equal(isVirtualCableOutput('Динамики (Steam Streaming Microphone)'), false)
  assert.equal(isVirtualCableOutput('Динамики (Realtek High Definition Audio)'), false)

  const devices = [
    out('default', 'По умолчанию'),
    out('hitpaw', 'Линия (HitPaw Virtual Audio)'),
    out('realtek', 'Динамики (Realtek High Definition Audio)'),
    out('vbcable', 'CABLE Input (VB-Audio Virtual Cable)'),
    out('hyperx', 'Наушники (HyperX Cloud II)')
  ]
  const sorted = sortSoundpadOutputs(devices)
  assert.equal(sorted[0].deviceId, 'vbcable')
  assert.equal(pickRecommendedOutput(devices)?.deviceId, 'vbcable')
  assert.equal(pickRecommendedOutput([out('hitpaw', 'Линия (HitPaw Virtual Audio)'), out('realtek', 'Динамики (Realtek)')]), null)
})

test('soundpad: подбирает реальный микрофон, обходя виртуальные кабели и стерео микшер', () => {
  assert.equal(isLoopbackInput('CABLE Output (VB-Audio Virtual Cable)'), true)
  assert.equal(isLoopbackInput('Стерео микшер (Realtek Audio)'), true)
  assert.equal(isLoopbackInput('Микрофон (HyperX QuadCast)'), false)

  const devices = [
    mic('default', 'По умолчанию - CABLE Output (VB-Audio Virtual Cable)'),
    mic('cable-out', 'CABLE Output (VB-Audio Virtual Cable)'),
    mic('real-mic', 'Микрофон (HyperX QuadCast)')
  ]
  assert.equal(pickRecommendedMic(devices)?.deviceId, 'real-mic')
})

test('soundpad: предупреждает о петле обратной связи между CABLE Output и CABLE Input', () => {
  assert.equal(
    isFeedbackPair('CABLE Output (VB-Audio Virtual Cable)', 'CABLE Input (VB-Audio Virtual Cable)'),
    true
  )
  assert.equal(
    isFeedbackPair('Микрофон (HyperX QuadCast)', 'CABLE Input (VB-Audio Virtual Cable)'),
    false
  )
})
