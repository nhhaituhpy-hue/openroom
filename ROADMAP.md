# Project priorities

These are areas for work, not promised release dates. The [distributed browser test](docs/distributed-qa.md) explains why media quality comes first.

| Problem | Useful next contribution | How to check it |
| --- | --- | --- |
| Competing voices change the set of forwarded tracks | Measure speaker changes, audio continuity and client CPU separately. | Compare one lecturer, three steady speakers and overlapping speech on the same hardware. Track each SSRC independently. |
| A working join page can hide unreachable media | Add a preflight for camera preview, microphone level and connectivity. | Deny permission, unplug a device, retry, and confirm no media is sent before consent. |
| New operators need examples for restricted networks | Document a tested TURN integration with short-lived credentials. | Demonstrate relay selection on a network that blocks direct media. |
| Long workshops produce many recording parts | Make failed uploads easier to recover safely. | Test a lost response, duplicate submission, disk pressure and browser restart. |

Good first contributions include testing the demo on a different operating system, checking Vietnamese labels on a phone, and improving anonymized troubleshooting examples. [Tell us what happened](https://github.com/nhhaituhpy-hue/openroom/issues/new/choose).
