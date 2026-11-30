using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace StreamdiscAudioCapture
{
    class Program
    {
        private const string VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK = "VAD\\Process_Loopback";
        private const int AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK = 1;
        private const int PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE = 0;
        private const int PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE = 1;

        private const int AUDCLNT_SHAREMODE_SHARED = 0;
        private const uint AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000;
        private const uint AUDCLNT_STREAMFLAGS_EVENTCALLBACK = 0x00040000;
        private const uint AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM = 0x80000000;
        private const uint AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY = 0x08000000;
        private const uint AUDCLNT_BUFFERFLAGS_SILENT = 0x00000002;

        private const uint SAMPLE_RATE = 48000;
        private const ushort CHANNELS = 2;
        private const ushort BITS_PER_SAMPLE = 16;
        private const ushort BLOCK_ALIGN = 4;

        private static readonly HashSet<string> DISCORD_PROCESS_NAMES = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "discord",
            "discordptb",
            "discordcanary",
            "discorddevelopment",
            "vesktop",
            "armcord",
            "dorion",
            "equibop"
        };

        private static readonly HashSet<string> IGNORED_SYSTEM_PROCESSES = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "textinputhost",
            "shellexperiencehost",
            "startmenuexperiencehost",
            "searchhost",
            "searchapp",
            "lockapp",
            "systemsettings",
            "applicationframehost",
            "nvidia overlay",
            "nvidia share",
            "rtss",
            "streamdiscaudiocapture"
        };

        [MTAThread]
        static int Main(string[] args)
        {
            if (args.Length == 0)
            {
                Console.Error.WriteLine("Usage: StreamdiscAudioCapture.exe --list | --capture-pid <pid> | --exclude-discord");
                return 1;
            }

            string cmd = args[0].ToLowerInvariant();
            if (cmd == "--list")
            {
                ListWindowsJson();
                return 0;
            }

            if (cmd == "--capture-pid")
            {
                if (args.Length < 2)
                {
                    Console.Error.WriteLine("Missing PID");
                    return 1;
                }
                uint pid;
                if (!uint.TryParse(args[1], out pid) || pid == 0)
                {
                    Console.Error.WriteLine("Invalid PID");
                    return 1;
                }
                return CaptureProcessLoopback(pid, PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE);
            }

            if (cmd == "--exclude-discord")
            {
                uint discordRootPid = FindDiscordRootPid();
                if (discordRootPid == 0)
                {
                    // Discord is not running; exclude our own silent PID so all PC audio passes cleanly.
                    discordRootPid = (uint)Process.GetCurrentProcess().Id;
                }
                return CaptureProcessLoopback(discordRootPid, PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE);
            }

            Console.Error.WriteLine("Unknown command: " + args[0]);
            return 1;
        }

        // ==================== WINDOW ENUMERATION (--list) ====================
        private class WindowItem
        {
            public uint Pid;
            public string ProcessName;
            public string Title;
            public bool IsForeground;
        }

        private static void ListWindowsJson()
        {
            IntPtr foregroundHwnd = GetForegroundWindow();
            uint foregroundPid = 0;
            if (foregroundHwnd != IntPtr.Zero)
            {
                GetWindowThreadProcessId(foregroundHwnd, out foregroundPid);
            }

            Dictionary<uint, WindowItem> byPid = new Dictionary<uint, WindowItem>();
            uint selfPid = (uint)Process.GetCurrentProcess().Id;

            EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
            {
                if (!IsWindowVisible(hWnd)) return true;
                if (IsWindowCloaked(hWnd)) return true;

                int titleLen = GetWindowTextLength(hWnd);
                if (titleLen <= 0) return true;

                StringBuilder sb = new StringBuilder(titleLen + 1);
                GetWindowText(hWnd, sb, sb.Capacity);
                string title = sb.ToString().Trim();
                if (string.IsNullOrEmpty(title)) return true;

                // Skip Streamdisc's own browser tab if titled Streamdisc
                uint pid;
                GetWindowThreadProcessId(hWnd, out pid);
                if (pid == 0 || pid == selfPid) return true;

                string procName = GetProcessNameSafe(pid);
                if (!string.IsNullOrEmpty(procName))
                {
                    if (DISCORD_PROCESS_NAMES.Contains(procName)) return true;
                    if (IGNORED_SYSTEM_PROCESSES.Contains(procName)) return true;
                }
                else
                {
                    procName = "Janela";
                }

                // Ignore tiny helper/overlay windows (but keep minimized/iconic windows like Alt-Tabbed games)
                if (!IsIconic(hWnd))
                {
                    RECT rect;
                    if (GetWindowRect(hWnd, out rect))
                    {
                        int w = rect.Right - rect.Left;
                        int h = rect.Bottom - rect.Top;
                        if (w < 100 || h < 80) return true;
                    }
                }

                WindowItem existing;
                if (!byPid.TryGetValue(pid, out existing) || title.Length > existing.Title.Length)
                {
                    byPid[pid] = new WindowItem
                    {
                        Pid = pid,
                        ProcessName = procName,
                        Title = title,
                        IsForeground = (pid == foregroundPid)
                    };
                }
                return true;
            }, IntPtr.Zero);

            List<WindowItem> items = new List<WindowItem>(byPid.Values);
            items.Sort(delegate(WindowItem a, WindowItem b)
            {
                if (a.IsForeground != b.IsForeground) return a.IsForeground ? -1 : 1;
                return string.Compare(a.Title, b.Title, StringComparison.OrdinalIgnoreCase);
            });

            uint discordPid = FindDiscordRootPid();

            StringBuilder json = new StringBuilder();
            json.Append("{\"discordDetected\":");
            json.Append(discordPid != 0 ? "true" : "false");
            json.Append(",\"discordRootPid\":");
            json.Append(discordPid);
            json.Append(",\"windows\":[");
            for (int i = 0; i < items.Count; i++)
            {
                if (i > 0) json.Append(",");
                WindowItem it = items[i];
                json.Append("{\"pid\":");
                json.Append(it.Pid);
                json.Append(",\"processName\":\"");
                json.Append(EscapeJson(it.ProcessName));
                json.Append("\",\"title\":\"");
                json.Append(EscapeJson(it.Title));
                json.Append("\",\"isForeground\":");
                json.Append(it.IsForeground ? "true" : "false");
                json.Append("}");
            }
            json.Append("]}");
            Console.OutputEncoding = Encoding.UTF8;
            Console.WriteLine(json.ToString());
        }

        private static string EscapeJson(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            StringBuilder sb = new StringBuilder(s.Length + 8);
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                switch (c)
                {
                    case '\\': sb.Append("\\\\"); break;
                    case '"': sb.Append("\\\""); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 32)
                        {
                            sb.AppendFormat("\\u{0:X4}", (int)c);
                        }
                        else
                        {
                            sb.Append(c);
                        }
                        break;
                }
            }
            return sb.ToString();
        }

        private static bool IsWindowCloaked(IntPtr hWnd)
        {
            int cloaked = 0;
            int hr = DwmGetWindowAttribute(hWnd, 14 /* DWMWA_CLOAKED */, out cloaked, Marshal.SizeOf(typeof(int)));
            return hr == 0 && cloaked != 0;
        }

        private static string GetProcessNameSafe(uint pid)
        {
            IntPtr hProc = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid);
            if (hProc != IntPtr.Zero)
            {
                try
                {
                    StringBuilder pathBuf = new StringBuilder(512);
                    int size = pathBuf.Capacity;
                    if (QueryFullProcessImageName(hProc, 0, pathBuf, ref size) && size > 0)
                    {
                        return Path.GetFileNameWithoutExtension(pathBuf.ToString());
                    }
                }
                finally
                {
                    CloseHandle(hProc);
                }
            }
            try
            {
                using (Process proc = Process.GetProcessById((int)pid))
                {
                    return proc.ProcessName ?? "";
                }
            }
            catch
            {
                return "";
            }
        }

        // ==================== DISCORD ROOT PID LOOKUP ====================
        private static uint FindDiscordRootPid()
        {
            Dictionary<uint, uint> parentMap = new Dictionary<uint, uint>();
            Dictionary<uint, string> nameMap = new Dictionary<uint, string>();
            List<uint> discordPids = new List<uint>();

            IntPtr snap = CreateToolhelp32Snapshot(0x00000002 /* TH32CS_SNAPPROCESS */, 0);
            if (snap == IntPtr.Zero || snap == new IntPtr(-1)) return 0;

            try
            {
                PROCESSENTRY32 pe = new PROCESSENTRY32();
                pe.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32));
                if (Process32First(snap, ref pe))
                {
                    do
                    {
                        string exe = Path.GetFileNameWithoutExtension(pe.szExeFile ?? "");
                        parentMap[pe.th32ProcessID] = pe.th32ParentProcessID;
                        nameMap[pe.th32ProcessID] = exe;
                        if (DISCORD_PROCESS_NAMES.Contains(exe))
                        {
                            discordPids.Add(pe.th32ProcessID);
                        }
                    } while (Process32Next(snap, ref pe));
                }
            }
            finally
            {
                CloseHandle(snap);
            }

            if (discordPids.Count == 0) return 0;

            // Find the root Discord process (the one whose parent is NOT another Discord process)
            for (int i = 0; i < discordPids.Count; i++)
            {
                uint pid = discordPids[i];
                uint ppid;
                string parentName;
                if (!parentMap.TryGetValue(pid, out ppid) ||
                    !nameMap.TryGetValue(ppid, out parentName) ||
                    !DISCORD_PROCESS_NAMES.Contains(parentName))
                {
                    return pid;
                }
            }
            return discordPids[0];
        }

        // ==================== WASAPI PROCESS LOOPBACK CAPTURE ====================
        private static int CaptureProcessLoopback(uint targetPid, int loopbackMode)
        {
            AUDIOCLIENT_ACTIVATION_PARAMS actParams = new AUDIOCLIENT_ACTIVATION_PARAMS();
            actParams.ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
            actParams.ProcessLoopbackParams.TargetProcessId = targetPid;
            actParams.ProcessLoopbackParams.ProcessLoopbackMode = loopbackMode;

            int paramsSize = Marshal.SizeOf(typeof(AUDIOCLIENT_ACTIVATION_PARAMS));
            IntPtr pActParams = Marshal.AllocHGlobal(paramsSize);
            Marshal.StructureToPtr(actParams, pActParams, false);

            PROPVARIANT propVar = new PROPVARIANT();
            propVar.vt = 65; // VT_BLOB
            propVar.cbSize = (uint)paramsSize;
            propVar.pBlobData = pActParams;

            IAudioClient audioClient = null;
            IAudioCaptureClient captureClient = null;
            AutoResetEvent sampleReadyEvent = null;
            IntPtr pWaveFmt = IntPtr.Zero;

            try
            {
                CompletionHandler handler = new CompletionHandler();
                IActivateAudioInterfaceAsyncOperation asyncOp;
                Guid iidAudioClient = typeof(IAudioClient).GUID;

                int hrActivate = ActivateAudioInterfaceAsync(
                    VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
                    ref iidAudioClient,
                    ref propVar,
                    handler,
                    out asyncOp
                );
                if (hrActivate < 0)
                {
                    Console.Error.WriteLine("ActivateAudioInterfaceAsync failed: 0x" + hrActivate.ToString("X8"));
                    return 2;
                }

                if (!handler.Wait(5000))
                {
                    Console.Error.WriteLine("ActivateAudioInterfaceAsync timed out");
                    return 3;
                }

                if (handler.ActivateResult < 0 || handler.AudioClient == null)
                {
                    Console.Error.WriteLine("Process loopback activation failed: 0x" + handler.ActivateResult.ToString("X8"));
                    return 4;
                }

                audioClient = handler.AudioClient;

                WAVEFORMATEX wfx = new WAVEFORMATEX();
                wfx.wFormatTag = 1; // WAVE_FORMAT_PCM
                wfx.nChannels = CHANNELS;
                wfx.nSamplesPerSec = SAMPLE_RATE;
                wfx.wBitsPerSample = BITS_PER_SAMPLE;
                wfx.nBlockAlign = BLOCK_ALIGN;
                wfx.nAvgBytesPerSec = SAMPLE_RATE * BLOCK_ALIGN;
                wfx.cbSize = 0;

                pWaveFmt = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(WAVEFORMATEX)));
                Marshal.StructureToPtr(wfx, pWaveFmt, false);

                uint flags = AUDCLNT_STREAMFLAGS_LOOPBACK |
                             AUDCLNT_STREAMFLAGS_EVENTCALLBACK |
                             AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM |
                             AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;

                int hrInit = audioClient.Initialize(
                    AUDCLNT_SHAREMODE_SHARED,
                    flags,
                    200000, // 20ms buffer
                    0,
                    pWaveFmt,
                    IntPtr.Zero
                );
                if (hrInit < 0)
                {
                    Console.Error.WriteLine("IAudioClient.Initialize failed: 0x" + hrInit.ToString("X8"));
                    return 5;
                }

                sampleReadyEvent = new AutoResetEvent(false);
                int hrEvent = audioClient.SetEventHandle(sampleReadyEvent.SafeWaitHandle.DangerousGetHandle());
                if (hrEvent < 0)
                {
                    Console.Error.WriteLine("IAudioClient.SetEventHandle failed: 0x" + hrEvent.ToString("X8"));
                    return 6;
                }

                object captureObj;
                Guid iidCapture = typeof(IAudioCaptureClient).GUID;
                int hrSvc = audioClient.GetService(ref iidCapture, out captureObj);
                if (hrSvc < 0 || captureObj == null)
                {
                    Console.Error.WriteLine("IAudioClient.GetService failed: 0x" + hrSvc.ToString("X8"));
                    return 7;
                }
                captureClient = (IAudioCaptureClient)captureObj;

                int hrStart = audioClient.Start();
                if (hrStart < 0)
                {
                    Console.Error.WriteLine("IAudioClient.Start failed: 0x" + hrStart.ToString("X8"));
                    return 8;
                }

                Stream stdout = Console.OpenStandardOutput();
                byte[] copyBuf = new byte[16384];
                byte[] silentBuf = new byte[16384];

                while (true)
                {
                    sampleReadyEvent.WaitOne(100);

                    uint packetFrames;
                    while (captureClient.GetNextPacketSize(out packetFrames) >= 0 && packetFrames > 0)
                    {
                        IntPtr pData;
                        uint numFrames;
                        uint bufFlags;
                        ulong devPos;
                        ulong qpcPos;

                        int hrBuf = captureClient.GetBuffer(out pData, out numFrames, out bufFlags, out devPos, out qpcPos);
                        if (hrBuf < 0) break;

                        int byteCount = (int)(numFrames * BLOCK_ALIGN);
                        if (byteCount > 0)
                        {
                            if ((bufFlags & AUDCLNT_BUFFERFLAGS_SILENT) != 0 || pData == IntPtr.Zero)
                            {
                                if (silentBuf.Length < byteCount)
                                {
                                    silentBuf = new byte[byteCount];
                                }
                                try
                                {
                                    stdout.Write(silentBuf, 0, byteCount);
                                }
                                catch
                                {
                                    captureClient.ReleaseBuffer(numFrames);
                                    return 0;
                                }
                            }
                            else
                            {
                                if (copyBuf.Length < byteCount)
                                {
                                    copyBuf = new byte[byteCount];
                                }
                                Marshal.Copy(pData, copyBuf, 0, byteCount);
                                try
                                {
                                    stdout.Write(copyBuf, 0, byteCount);
                                }
                                catch
                                {
                                    captureClient.ReleaseBuffer(numFrames);
                                    return 0;
                                }
                            }
                        }

                        captureClient.ReleaseBuffer(numFrames);
                    }

                    try
                    {
                        stdout.Flush();
                    }
                    catch
                    {
                        return 0;
                    }
                }
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("Capture exception: " + ex.Message);
                return 9;
            }
            finally
            {
                if (audioClient != null)
                {
                    try { audioClient.Stop(); } catch { }
                    Marshal.ReleaseComObject(audioClient);
                }
                if (captureClient != null)
                {
                    Marshal.ReleaseComObject(captureClient);
                }
                if (sampleReadyEvent != null)
                {
                    sampleReadyEvent.Close();
                }
                if (pWaveFmt != IntPtr.Zero)
                {
                    Marshal.FreeHGlobal(pWaveFmt);
                }
                if (pActParams != IntPtr.Zero)
                {
                    Marshal.FreeHGlobal(pActParams);
                }
            }
        }

        private class CompletionHandler : IActivateAudioInterfaceCompletionHandler, IAgileObject
        {
            private readonly ManualResetEvent _done = new ManualResetEvent(false);
            public int ActivateResult = -1;
            public IAudioClient AudioClient = null;

            public void ActivateCompleted(IActivateAudioInterfaceAsyncOperation activateOperation)
            {
                try
                {
                    object activated;
                    int hr;
                    activateOperation.GetActivateResult(out hr, out activated);
                    ActivateResult = hr;
                    AudioClient = activated as IAudioClient;
                }
                catch
                {
                    ActivateResult = -1;
                }
                finally
                {
                    _done.Set();
                }
            }

            public bool Wait(int timeoutMs)
            {
                return _done.WaitOne(timeoutMs);
            }
        }

        // ==================== COM INTERFACES & P/INVOKE ====================
        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("94ea2b94-e9cc-49e0-c0ff-ee64ca8f5b90")]
        private interface IAgileObject { }

        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("41D949AB-9862-444A-80F6-C261334DA5EB")]
        private interface IActivateAudioInterfaceCompletionHandler
        {
            void ActivateCompleted(IActivateAudioInterfaceAsyncOperation activateOperation);
        }

        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D")]
        private interface IActivateAudioInterfaceAsyncOperation
        {
            void GetActivateResult(
                out int activateResult,
                [MarshalAs(UnmanagedType.IUnknown)] out object activatedInterface
            );
        }

        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2")]
        private interface IAudioClient
        {
            [PreserveSig]
            int Initialize(
                int shareMode,
                uint streamFlags,
                long hnsBufferDuration,
                long hnsPeriodicity,
                IntPtr pFormat,
                IntPtr audioSessionGuid
            );
            [PreserveSig] int GetBufferSize(out uint numBufferFrames);
            [PreserveSig] int GetStreamLatency(out long hnsLatency);
            [PreserveSig] int GetCurrentPadding(out uint numPaddingFrames);
            [PreserveSig] int IsFormatSupported(int shareMode, IntPtr pFormat, out IntPtr closestMatchFormat);
            [PreserveSig] int GetMixFormat(out IntPtr deviceFormatPointer);
            [PreserveSig] int GetDevicePeriod(out long defaultDevicePeriod, out long minimumDevicePeriod);
            [PreserveSig] int Start();
            [PreserveSig] int Stop();
            [PreserveSig] int Reset();
            [PreserveSig] int SetEventHandle(IntPtr eventHandle);
            [PreserveSig] int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
        }

        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317")]
        private interface IAudioCaptureClient
        {
            [PreserveSig]
            int GetBuffer(
                out IntPtr data,
                out uint numFramesToRead,
                out uint flags,
                out ulong devicePosition,
                out ulong qpcPosition
            );
            [PreserveSig] int ReleaseBuffer(uint numFramesRead);
            [PreserveSig] int GetNextPacketSize(out uint numFramesInNextPacket);
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS
        {
            public uint TargetProcessId;
            public int ProcessLoopbackMode;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct AUDIOCLIENT_ACTIVATION_PARAMS
        {
            public int ActivationType;
            public AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS ProcessLoopbackParams;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct PROPVARIANT
        {
            public ushort vt;
            public ushort wReserved1;
            public ushort wReserved2;
            public ushort wReserved3;
            public uint cbSize;
            public IntPtr pBlobData;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct WAVEFORMATEX
        {
            public ushort wFormatTag;
            public ushort nChannels;
            public uint nSamplesPerSec;
            public uint nAvgBytesPerSec;
            public ushort nBlockAlign;
            public ushort wBitsPerSample;
            public ushort cbSize;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
        private struct PROCESSENTRY32
        {
            public uint dwSize;
            public uint cntUsage;
            public uint th32ProcessID;
            public IntPtr th32DefaultHeapID;
            public uint th32ModuleID;
            public uint cntThreads;
            public uint th32ParentProcessID;
            public int pcPriClassBase;
            public uint dwFlags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
            public string szExeFile;
        }

        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("Mmdevapi.dll", ExactSpelling = true)]
        private static extern int ActivateAudioInterfaceAsync(
            [In, MarshalAs(UnmanagedType.LPWStr)] string deviceInterfacePath,
            [In] ref Guid riid,
            [In] ref PROPVARIANT activationParams,
            [In] IActivateAudioInterfaceCompletionHandler completionHandler,
            out IActivateAudioInterfaceAsyncOperation activationOperation
        );

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("dwmapi.dll")]
        private static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr CreateToolhelp32Snapshot(uint dwFlags, uint th32ProcessID);

        [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern bool Process32First(IntPtr hSnapshot, ref PROCESSENTRY32 lppe);

        [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern bool Process32Next(IntPtr hSnapshot, ref PROCESSENTRY32 lppe);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, uint dwProcessId);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool QueryFullProcessImageName(IntPtr hProcess, int dwFlags, StringBuilder lpExeName, ref int lpdwSize);
    }
}
