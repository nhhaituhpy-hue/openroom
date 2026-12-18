# Testing a 500-participant target

`MAX_PEERS_PER_ROOM` defaults to 500 in the regular configuration. It is an admission check, not proof that a server can support that many viewers. The standalone local demo sets a separate limit of eight.

Define the workload first. A lecture with one microphone and a shared screen is different from a class where 500 people each publish three simulcast layers. For example, the [capacity model](capacity-planning.md) gives 3.94 Mbps per viewer for one camera, one voice and a screen. At 500 viewers that would be about 1.97 Gbps **before** overhead. Do not assume a 1 Gbps connection will suffice.

## What to measure

1. Record the server CPU model, single-worker utilization, browser versions, media path, resolution, codec and network limits. Verify the firewall and port budget across all rooms.
2. Start with two real browsers. Increase the room size in small steps. Keep enough test machines available so that CPU saturation does not mask the result. Separate signaling-only listeners from browsers that decode media.
3. At each step, measure join success, time to first decoded frame, audio continuity, loss, and throughput. Test a burst of hands and a round of break/resume. Stop when thresholds for your class are exceeded.
4. Compare the defaults (`ACTIVE_SPEAKER_AUDIO_COUNT=3`, `ACTIVE_SPEAKER_VIDEO_COUNT=6`) with a smaller stage. Screen shares add traffic independently. Do not use `FORWARD_POLICY=all` for a large test.

A room is attached to one worker. The current JSON store requires a single writer. A generic load balancer does not split that room across machines or synchronize its state.

[Browser methodology](load-testing.md) · [Observed results and open questions](distributed-qa.md)
