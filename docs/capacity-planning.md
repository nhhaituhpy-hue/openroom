# Capacity planning

Estimate from the number of publishers and the media each viewer actually receives. Room size alone does not determine server load. The [31-browser report](distributed-qa.md) is a measurement; the numbers below are examples for planning.

## Network

For a first approximation, multiply the number of viewers by the sum of the forwarded track bitrates per viewer. Include each screen share separately. Add margin for retransmissions, protocol overhead, signaling and other rooms.

| Example mix per viewer | Assumed media per viewer | 100 viewers, before overhead |
| --- | ---: | ---: |
| One 40 kbps voice and one 900 kbps camera | 0.94 Mbps | 94 Mbps |
| Same mix plus a 3 Mbps screen | 3.94 Mbps | 394 Mbps |
| Three 40 kbps voices, six 900 kbps cameras and a 3 Mbps screen | 8.52 Mbps | 852 Mbps |

These assumptions are deliberately explicit. A thumbnail can consume much less; screen content and network adaptation change the rate. For ingress, measure each sender's actual layers rather than multiplying the top layer by all participants. Listeners do not publish audio or video.

## Worker, ports and storage

One room uses one mediasoup worker. Extra workers can distribute separate rooms, not partition a single meeting. `WORKER_SCHEDULER=least-load` uses fresh per-worker CPU samples and current producer/consumer counts to choose a worker for a new room; it does not migrate existing rooms. With `AUDIO_POLICY=adaptive`, rooms of up to 10 admitted peers forward every eligible mic, then 6 / 4 / 3 at 20 / 50 / 100 peers, with an eligible host first. This increases audio consumers per viewer in small rooms; measure per-core load, total resident memory, network saturation, packet loss and device CPU at the same time. A busy guest machine can make a healthy server look slow.

A guest needs a receive transport, and a publisher can also need a send transport. Allow at least two port numbers per potential participant plus headroom across rooms, with both UDP and TCP permitted. Keep the published range manageable and check for collisions.

For recordings, measure the size of all parts of a representative lesson and multiply by the number of lessons retained. Budget separately for backups and exports. The server refuses new uploads below 512 MiB free; it does not enforce a retention schedule.

See [deployment](deployment.md), [scale testing](scaling-500.md) and [recordings](recording.md).
