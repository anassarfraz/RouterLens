## Summary
<!-- Briefly describe what this PR changes or which modem adapter it adds. -->

## Type of Change
- [ ] New modem / router adapter
- [ ] Bug fix
- [ ] Feature / UI improvement
- [ ] Linux / macOS system stats support
- [ ] Documentation

## Testing
- [ ] `npm run check` passes
- [ ] Tested in Demo Mode (`npm run demo`)
- [ ] Tested on real hardware (model & firmware: `...`)

## Safety & Privacy Checklist
- [ ] Strictly read-only on modem/router (no config changes or reboots)
- [ ] No `eval()` / `new Function()`, and router strings are escaped with `esc()`
- [ ] Zero external dependencies added
- [ ] No `data/`, `data-demo/`, `.env`, passwords, real MACs, real Wi-Fi names, or personal screenshots committed
