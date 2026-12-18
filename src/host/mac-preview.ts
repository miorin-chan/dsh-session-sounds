// afplay can stay alive long after the last audio frame. For interactive previews,
// follow AVAudioPlayer's playback position instead. The filename is a separate
// osascript argument and never part of the JavaScript for Automation program.
export const macPreview = `
ObjC.import('AVFoundation')

function previewEnd(url, mode, duration) {
  if (mode !== 'system') return duration
  try {
    ObjC.import('Accelerate')
    ObjC.bindFunction('vDSP_maxmgv', ['void', ['float *', 'long', 'float *', 'unsigned long']])
    const file = $.AVAudioFile.alloc.initForReadingError(url, null)
    const format = file.processingFormat
    const block = $.AVAudioPCMBuffer.alloc.initWithPCMFormatFrameCapacity(format, 1024)
    const peak = Ref()
    let last = 0
    // Check the whole file so a gap between notes never ends a preview.
    for (let frame = 0; frame < file.length;) {
      if (!file.readIntoBufferError(block, null) || !block.frameLength) return duration
      frame += block.frameLength
      for (let channel = 0; channel < format.channelCount; channel++) {
        $.vDSP_maxmgv(block.floatChannelData[channel], 1, peak, block.frameLength)
        if (peak[0] > 0.001) { // -60 dBFS
          last = frame
          break
        }
      }
    }
    // Allow the tail to decay for another 80 ms. Keep entirely quiet files intact.
    return last ? Math.min(duration, last / format.sampleRate + 0.08) : duration
  } catch {
    return duration
  }
}

function run(argv) {
  const url = $.NSURL.fileURLWithPath(argv[0])
  const player = $.AVAudioPlayer.alloc.initWithContentsOfURLError(url, null)
  if (!player || !(player.duration > 0)) throw Error('Invalid sound')
  const duration = player.duration
  const end = previewEnd(url, argv[1], duration)
  if (!player.play) throw Error('Playback failed')
  while (player.playing) {
    if (end < duration && player.currentTime >= end) {
      player.stop
      break
    }
    $.NSThread.sleepForTimeInterval(0.015)
  }
}
`
