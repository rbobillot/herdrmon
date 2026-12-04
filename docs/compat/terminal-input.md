# Terminal input on Herdr v0.1.20

Stock Herdr v0.1.20 does not expose a typing signal. This optional [source patch](herdr-app-v0.1.20-input.patch) adds one to the **app**, not the core. Building it does not install a host, replace the running app, or change permissions. A mod running in the stock app still cannot detect terminal input this way.

## Build a separate copy
From a Herdrmon checkout on macOS or Linux, with the [upstream build prerequisites](https://github.com/herdrdev/herdr-app/tree/v0.1.20#build-from-source) (Rust 1.95.0 and Zig 0.16.0 on `PATH`):

```sh
herdrmon=$(pwd -P)
work=$(mktemp -d)
git clone --branch v0.1.20 --depth 1 --recurse-submodules --shallow-submodules \
  https://github.com/herdrdev/herdr-app.git "$work/host"
cd "$work/host"
test "$(git rev-parse HEAD)" = 4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e &&
  git apply --check "$herdrmon/docs/compat/herdr-app-v0.1.20-input.patch" &&
  git apply "$herdrmon/docs/compat/herdr-app-v0.1.20-input.patch" &&
  cargo +1.95.0 test --locked --bin herdr-app terminal_input_generation_polls_attached_user_input &&
  cargo +1.95.0 build --locked --bin herdr-app
```

The executable stays at `target/debug/herdr-app`; do not run `just install`. To try Herdrmon in this build beside the regular app, use a separate app home **and** core session (`hc` must already be on `PATH`). This follows upstream’s benchmark isolation; the `unset` prevents an enclosing Herdr terminal from pointing the new window back to its core.

```sh
(
  unset HC_SOCKET HC_TERMINAL_ID HC_TERMINAL_SOCKET HC_SCOPE
  export HERDR_APP_HOME="$work/app" HC_SESSION="hm94-$$"
  export XDG_CONFIG_HOME="$work/config" XDG_STATE_HOME="$work/state"
  sh "$herdrmon/tools/install.sh" && ./target/debug/herdr-app
)
```

## Mod contract
Use a namespace import so the same module loads on stock Herdr:

```js
import * as host from "herdr";
const generation = host.terminalInputGeneration?.(address);
```

- `undefined`: unsupported host; `null`: no attached view for that address in this host. Neither means zero.
- A new attachment starts at `0`. A read sums the attached views for the exact terminal address, including a float or swapped view. Focus changes alone do not change it. Compare successive valid samples for an **increase**; rebaseline after a detach, decrease or address change. Polling observes batches, not individual keystrokes or their timing.
- Advances on nonempty terminal input from local UI events (keys, committed IME text, native paste, and forwarded mouse input). A mod or CLI calling `terminal.paste` or `terminal.send_key` is a command, not evidence that someone typed. Output, protocol replies and composition previews also do not count. The patch exposes no text, bytes, timestamp, event subscription, process activity or persistent history.
