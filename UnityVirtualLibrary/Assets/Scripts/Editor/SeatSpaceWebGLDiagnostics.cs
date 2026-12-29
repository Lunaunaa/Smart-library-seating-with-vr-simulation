using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine.SceneManagement;
using UnityEngine;

public static class SeatSpaceWebGLDiagnostics
{
    // An empty scene isolates scene serialization from the library scene.
    // Player scripts and project settings remain the same as the full build.
    [MenuItem("SeatSpace/Build minimal WebGL diagnostic")]
    public static void BuildMinimal()
    {
        var output = Environment.GetEnvironmentVariable("SEATSPACE_DIAGNOSTIC_OUTPUT");
        var root = Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", "tmp"));
        if (string.IsNullOrEmpty(output))
            output = Path.Combine(root, "UnityWebGLGuiMinimal-" + DateTime.UtcNow.ToString("yyyyMMddHHmmss"));
        if (!Path.GetFullPath(output).StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Diagnostic output must be a new directory inside repository tmp.");
        if (File.Exists(output))
            throw new InvalidOperationException("Diagnostic output path is a file.");
        var scenePath = Environment.GetEnvironmentVariable("SEATSPACE_DIAGNOSTIC_SCENE");
        if (string.IsNullOrEmpty(scenePath))
            scenePath = "Assets/Scenes/SeatSpaceBuildDiagnostic_56be2e40130e47a0b5f99ce0376bc7c6.unity";
        if (string.IsNullOrEmpty(scenePath) || !scenePath.StartsWith("Assets/Scenes/SeatSpaceBuildDiagnostic_", StringComparison.Ordinal)
            || AssetDatabase.LoadAssetAtPath<SceneAsset>(scenePath) == null)
            throw new InvalidOperationException("Specify the existing diagnostic scene.");
        Directory.CreateDirectory(output);
        Debug.Log("SeatSpace Bee build threads: " + (Environment.GetEnvironmentVariable("BEE_BUILD_THREADS") ?? "default"));
        Debug.Log("SeatSpace minimal WebGL diagnostic starting: " + output);
        var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions {
            scenes = new[] { scenePath }, locationPathName = output,
            target = BuildTarget.WebGL, options = BuildOptions.None
        });
        Debug.Log("SeatSpace minimal WebGL diagnostic result: " + report.summary.result + " duration: " + report.summary.totalTime);
        if (report.summary.result != BuildResult.Succeeded)
            throw new InvalidOperationException("Minimal WebGL build failed: " + report.summary.result);
    }
}
