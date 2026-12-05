// Pure: which program starts the soundtrack player (unit tested in tools/spaces.test.mjs).

/** How to start the player: PowerShell on Windows, sh elsewhere. With WSL, herdr-core runs the
 *  player inside the distro, which reaches Windows PowerShell through interop as `powershell.exe`;
 *  appHome() and the index's paths stay Windows paths, which is what play.ps1 needs. */
export function playerRunner(platform, wsl, home) {
  if (platform === "windows") {
    return [wsl ? "powershell.exe" : "powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", `${home}/mods/herdrmon/play.ps1`];
  }
  return ["sh", `${home}/mods/herdrmon/play.sh`];
}
