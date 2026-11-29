using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Reflection;

[assembly: AssemblyTitle("外包AI面试助手音频采集")]
[assembly: AssemblyProduct("外包AI面试助手")]
[assembly: AssemblyCompany("外包AI")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

internal static class PracticeLoopback
{
    private const uint Rate = 16000;
    private const ushort BytesPerSample = 2;
    private const int ChunkBytes = (int)Rate * BytesPerSample / 10;
    private const int MaxBufferedBytes = ChunkBytes * 5;
    private const uint Loopback = 0x00020000;
    private const uint AutoConvertPcm = 0x80000000;
    private const uint DefaultSrcQuality = 0x08000000;
    private const uint BufferSilent = 0x2;

    [STAThread]
    private static int Main()
    {
        using (var stop = new ManualResetEvent(false))
        {
            var watchInput = new Thread(() => WaitForInput(stop));
            watchInput.IsBackground = true;
            watchInput.Start();
            try
            {
                Capture(stop);
                return 0;
            }
            catch (COMException error)
            {
                Console.Error.WriteLine("ERROR {0} 0x{1:X8}", error.Message, error.ErrorCode);
                return 1;
            }
            catch (IOException)
            {
                return 0;
            }
            catch (Exception error)
            {
                Console.Error.WriteLine("ERROR {0}", error.GetType().Name);
                return 1;
            }
        }
    }

    private static void WaitForInput(EventWaitHandle stop)
    {
        try
        {
            using (var input = Console.OpenStandardInput())
            {
                input.ReadByte();
            }
        }
        catch (IOException)
        {
        }
        finally
        {
            try
            {
                stop.Set();
            }
            catch (ObjectDisposedException)
            {
            }
        }
    }

    private static void Capture(EventWaitHandle stop)
    {
        var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        IMMDevice endpoint = null;
        IAudioClient client = null;
        IAudioCaptureClient capture = null;
        var started = false;
        try
        {
            // eRender, eMultimedia selects the default playback endpoint.
            Check(enumerator.GetDefaultAudioEndpoint(0, 1, out endpoint), "default-playback");
            object activated;
            var audioClientId = typeof(IAudioClient).GUID;
            Check(endpoint.Activate(ref audioClientId, 23, IntPtr.Zero, out activated), "activate-playback");
            client = (IAudioClient)activated;

            var format = new WaveFormat
            {
                FormatTag = 1,
                Channels = 1,
                SamplesPerSecond = Rate,
                BytesPerSecond = Rate * BytesPerSample,
                BlockAlign = BytesPerSample,
                BitsPerSample = 16
            };
            // Ask the shared-mode audio engine to mix and resample to the output format.
            Check(client.Initialize(0, Loopback | AutoConvertPcm | DefaultSrcQuality,
                2000000L, 0, ref format, IntPtr.Zero), "initialize-loopback");

            var captureClientId = typeof(IAudioCaptureClient).GUID;
            Check(client.GetService(ref captureClientId, out activated), "open-loopback-buffer");
            capture = (IAudioCaptureClient)activated;
            Check(client.Start(), "start-loopback");
            started = true;
            Console.Error.WriteLine("READY");
            Console.Error.Flush();

            using (var output = Console.OpenStandardOutput())
            {
                StreamAudio(capture, stop, output);
            }
        }
        finally
        {
            if (started) client.Stop();
            if (capture != null) Marshal.ReleaseComObject(capture);
            if (client != null) Marshal.ReleaseComObject(client);
            if (endpoint != null) Marshal.ReleaseComObject(endpoint);
            Marshal.ReleaseComObject(enumerator);
        }
    }

    private static void StreamAudio(IAudioCaptureClient capture, EventWaitHandle stop, Stream output)
    {
        var queue = new Queue<byte>(MaxBufferedBytes);
        var scratch = new byte[ChunkBytes];
        var chunk = new byte[ChunkBytes];
        var clock = Stopwatch.StartNew();
        var interval = Stopwatch.Frequency / 10;
        var nextWrite = interval;
        while (!stop.WaitOne(0))
        {
            ReadPackets(capture, queue, ref scratch);
            if (clock.ElapsedTicks >= nextWrite)
            {
                var available = Math.Min(chunk.Length, queue.Count);
                for (var i = 0; i < available; i++) chunk[i] = queue.Dequeue();
                Array.Clear(chunk, available, chunk.Length - available);
                output.Write(chunk, 0, chunk.Length);
                output.Flush();

                nextWrite += interval;
                if (nextWrite <= clock.ElapsedTicks) nextWrite = clock.ElapsedTicks + interval;
            }
            stop.WaitOne(5);
        }
    }

    private static void ReadPackets(IAudioCaptureClient capture, Queue<byte> queue, ref byte[] scratch)
    {
        uint packetFrames;
        Check(capture.GetNextPacketSize(out packetFrames), "next-audio-packet");
        while (packetFrames > 0)
        {
            IntPtr buffer;
            uint frames;
            uint flags;
            Check(capture.GetBuffer(out buffer, out frames, out flags, IntPtr.Zero, IntPtr.Zero), "read-audio-packet");
            try
            {
                var length = checked((int)frames * BytesPerSample);
                if (length > scratch.Length) Array.Resize(ref scratch, length);
                if ((flags & BufferSilent) != 0)
                {
                    Array.Clear(scratch, 0, length);
                }
                else if (length > 0)
                {
                    Marshal.Copy(buffer, scratch, 0, length);
                }
                for (var i = 0; i < length; i++)
                {
                    if (queue.Count >= MaxBufferedBytes) queue.Dequeue();
                    queue.Enqueue(scratch[i]);
                }
            }
            finally
            {
                Check(capture.ReleaseBuffer(frames), "release-audio-packet");
            }
            Check(capture.GetNextPacketSize(out packetFrames), "next-audio-packet");
        }
    }

    private static void Check(int result, string stage)
    {
        if (result < 0) throw new COMException(stage, result);
    }

    [StructLayout(LayoutKind.Sequential, Pack = 2)]
    private struct WaveFormat
    {
        public ushort FormatTag;
        public ushort Channels;
        public uint SamplesPerSecond;
        public uint BytesPerSecond;
        public ushort BlockAlign;
        public ushort BitsPerSample;
        public ushort ExtraSize;
    }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    private class MMDeviceEnumerator
    {
    }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int flow, uint mask, out IntPtr devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice endpoint);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, uint context, IntPtr parameters,
            [MarshalAs(UnmanagedType.IUnknown)] out object result);
    }

    [ComImport, Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioClient
    {
        [PreserveSig] int Initialize(int mode, uint flags, long duration, long period,
            ref WaveFormat format, IntPtr session);
        [PreserveSig] int GetBufferSize(out uint frames);
        [PreserveSig] int GetStreamLatency(out long latency);
        [PreserveSig] int GetCurrentPadding(out uint frames);
        [PreserveSig] int IsFormatSupported(int mode, IntPtr format, IntPtr closest);
        [PreserveSig] int GetMixFormat(out IntPtr format);
        [PreserveSig] int GetDevicePeriod(out long defaultPeriod, out long minimumPeriod);
        [PreserveSig] int Start();
        [PreserveSig] int Stop();
        [PreserveSig] int Reset();
        [PreserveSig] int SetEventHandle(IntPtr handle);
        [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
    }

    [ComImport, Guid("C8ADBD64-E71E-48A0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioCaptureClient
    {
        [PreserveSig] int GetBuffer(out IntPtr data, out uint frames, out uint flags,
            IntPtr devicePosition, IntPtr clockPosition);
        [PreserveSig] int ReleaseBuffer(uint frames);
        [PreserveSig] int GetNextPacketSize(out uint frames);
    }
}
