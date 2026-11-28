using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Threading;

class Launcher {
    const string NODE_VERSION = "v24.13.1";

    static string GetLanIp() {
        try {
            foreach (var ni in NetworkInterface.GetAllNetworkInterfaces()) {
                if (ni.OperationalStatus != OperationalStatus.Up) continue;
                if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                foreach (var addr in ni.GetIPProperties().UnicastAddresses) {
                    if (addr.Address.AddressFamily == AddressFamily.InterNetwork) {
                        return addr.Address.ToString();
                    }
                }
            }
        } catch {}
        return "127.0.0.1";
    }

    static bool IsNode22Plus(string nodePath) {
        try {
            var psi = new ProcessStartInfo {
                FileName = nodePath,
                Arguments = "-e \"process.exit(parseInt(process.versions.node.split('.')[0],10)>=22?0:1)\"",
                UseShellExecute = false,
                CreateNoWindow = true
            };
            using (var p = Process.Start(psi)) {
                p.WaitForExit(3000);
                return p.ExitCode == 0;
            }
        } catch {
            return false;
        }
    }

    static string EnsureNodeRuntime(string dataDir) {
        string localRuntime = Path.Combine(dataDir, "runtime", "node.exe");
        if (File.Exists(localRuntime) && IsNode22Plus(localRuntime)) return localRuntime;
        if (IsNode22Plus("node")) return "node";

        Console.WriteLine("First-time setup: downloading Node.js " + NODE_VERSION + " runtime...");
        Directory.CreateDirectory(Path.Combine(dataDir, "runtime"));
        string zipName = "node-" + NODE_VERSION + "-win-x64.zip";
        string zipPath = Path.Combine(dataDir, zipName);
        string extractDir = Path.Combine(dataDir, "runtime_tmp");

        ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
        using (var wc = new WebClient()) {
            wc.DownloadFile("https://nodejs.org/dist/" + NODE_VERSION + "/" + zipName, zipPath);
        }
        if (Directory.Exists(extractDir)) Directory.Delete(extractDir, true);
        ZipFile.ExtractToDirectory(zipPath, extractDir);

        string extractedNode = Path.Combine(extractDir, "node-" + NODE_VERSION + "-win-x64", "node.exe");
        File.Copy(extractedNode, localRuntime, true);
        try { File.Delete(zipPath); } catch {}
        try { Directory.Delete(extractDir, true); } catch {}
        Console.WriteLine("Runtime ready.");
        return localRuntime;
    }

    static void Main(string[] args) {
        string baseDir = AppDomain.CurrentDomain.BaseDirectory;
        string appDir = Path.Combine(baseDir, "app");
        string serverJs = Path.Combine(appDir, "server.js");

        if (!File.Exists(serverJs)) {
            Console.Error.WriteLine("Missing app\\server.js in " + baseDir);
            Console.ReadKey();
            return;
        }

        string dataDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "RupeeTrack"
        );
        Directory.CreateDirectory(dataDir);

        string nodeExe;
        try {
            nodeExe = EnsureNodeRuntime(dataDir);
        } catch (Exception ex) {
            Console.Error.WriteLine("Failed to set up Node.js runtime: " + ex.Message);
            Console.ReadKey();
            return;
        }

        var psi = new ProcessStartInfo {
            FileName = nodeExe,
            Arguments = "\"" + serverJs + "\"",
            WorkingDirectory = appDir,
            UseShellExecute = false
        };
        psi.EnvironmentVariables["DB_PATH"] = Path.Combine(dataDir, "expenses.db");

        var proc = Process.Start(psi);
        Thread.Sleep(1500);
        string url = "http://" + GetLanIp() + ":18473";
        try {
            Process.Start(new ProcessStartInfo { FileName = url, UseShellExecute = true });
        } catch {}

        if (proc != null) proc.WaitForExit();
    }
}
