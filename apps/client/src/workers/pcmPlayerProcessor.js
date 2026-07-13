// PCMPlayerProcessor: Receives PCM data from main thread and outputs it with buffering
class PCMPlayerProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    // Use a circular buffer for better performance
    this.bufferSize = 48000 // 1 second buffer at 48kHz
    this.buffer = new Float32Array(this.bufferSize)
    this.writeIndex = 0
    this.readIndex = 0
    this.samplesInBuffer = 0
    this.isPlaying = false
    
    // Tuned for network jitter - larger buffer = more latency but smoother audio
    this.minBufferSize = 9600  // 200ms - wait for this much before playing
    this.lowWaterMark = 2400   // 50ms - stop if below this to avoid clicks
    
    this.port.onmessage = (event) => {
      const data = event.data
      const samplesToWrite = Math.min(data.length, this.bufferSize - this.samplesInBuffer)
      
      for (let i = 0; i < samplesToWrite; i++) {
        this.buffer[this.writeIndex] = data[i]
        this.writeIndex = (this.writeIndex + 1) % this.bufferSize
      }
      this.samplesInBuffer += samplesToWrite
      
      // If buffer is full, we're getting data faster than playing - drop oldest
      if (samplesToWrite < data.length) {
        const dropped = data.length - samplesToWrite
        this.readIndex = (this.readIndex + dropped) % this.bufferSize
        this.samplesInBuffer = this.bufferSize - dropped
      }
    }
  }

  process(inputs, outputs) {
    const output = outputs[0]
    const channel = output[0]
    const frameSize = channel.length // Usually 128 samples
    
    // Start playing only when we have enough buffered data
    if (!this.isPlaying && this.samplesInBuffer >= this.minBufferSize) {
      this.isPlaying = true
    }
    
    // Stop playing if buffer runs too low (prevents clicks from underrun)
    if (this.isPlaying && this.samplesInBuffer < this.lowWaterMark) {
      this.isPlaying = false
    }
    
    for (let i = 0; i < frameSize; i++) {
      if (this.isPlaying && this.samplesInBuffer > 0) {
        channel[i] = this.buffer[this.readIndex]
        this.readIndex = (this.readIndex + 1) % this.bufferSize
        this.samplesInBuffer--
      } else {
        channel[i] = 0
      }
    }
    
    return true
  }
}
registerProcessor('pcm-player-processor', PCMPlayerProcessor)

// This is the processor that captures PCM data
class AudioEncoderProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0]
    if (input && input[0]) {
      // Send Float32Array data to main thread
      this.port.postMessage(input[0]) // mono channel
    }
    return true
  }
}
registerProcessor('audio-encoder-processor', AudioEncoderProcessor)
