# @system/runtime-web scripts

[web-canary](web-canary): the Website Worker canary. It runs every six hours, from the systemd units of
[@system/bundle](../../bundle/README.md#web-canary-units); a run exits 1 when a Work was refused or did not end
`succeeded`, so the unit shows it. See the [package README](../README.md).
