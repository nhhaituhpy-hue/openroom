# One host and 30 browser guests

This is a controlled engineering test of [573e733](https://github.com/nhhaituhpy-hue/openroom/commit/573e73320204a5fd9c76ac9054bcf46f02415f20), not a count of users, schools or production deployments. It measured one classroom, not the maximum room size.

## Test setup

One Linux VM ran the Docker Compose stack and the host browser. Three other VMs each ran ten separate graphical Chromium processes with independent profiles. Each VM had 4 vCPUs and 8 GiB of memory. The guests used generated WAV input and Chromium moving test video. The host used simulated devices. The four machines were connected through a temporary private WebSocket bridge for the app and its media port range. That transport differs from public UDP, NAT traversal and TURN. No physical microphone, camera or loudspeaker was evaluated.

The test compared browser WebRTC statistics, received Web Audio levels, rendered video, and the SFU's transport and producer counts. The SFU used the default active-speaker policy: up to three microphones and six cameras per recipient, plus screen shares. Sending 31 cameras does not mean receiving 31 videos per browser.

| Check | Observation |
| --- | --- |
| Admission | 30 distinct guests plus one host. All guests received the host's audio, decoded video and received a test chat message. |
| Moderation | All 30 guests raised a hand. Approving them did not start any guest device. Revoking three active guests stopped their audio and video tracks. |
| All devices on | The SFU saw advancing packet counters for 31 audio and 31 video producers across two snapshots about 45 seconds apart. All 30 guest browsers encoded and decoded video in a shorter sample. |
| Three guest speakers | Each guest browser reported a non-silent signal in all 85 checks over roughly 8.5 seconds. The host received three audio and three video streams. |
| Everyone speaking | All three guest VMs hit 100% CPU. Audio sampling was inconsistent: 536 of 748 completed checks detected signal. Timers ran late and active tracks changed. This is **not** a packet-loss ratio or a measurement of audible downtime. |
| Break and resume | All 31 remained in the room with zero media transports during the break. All 30 guests received audio and video again after the host resumed and turned devices on. No guest device started automatically. |
| Reload | One guest per VM rejoined the same room after reloading. Each returned as a listener. |

## How to interpret this

The small-speaker classroom worked in this setup. All-speaker audio continuity remains unresolved. A saturated test machine can delay browser measurement itself. The test cannot separate that effect from speaker changes or the private bridge. It also does not establish long-running reliability, internet latency, speech intelligibility or a hardware recommendation.

For a follow-up, reduce browser density per machine, use physical endpoints as controls and compare direct media with relayed transport. Track audio by source rather than subtracting totals across different sets of streams. See [test procedure](load-testing.md) and [current priorities](../ROADMAP.md).
