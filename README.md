# Raincheck

Raincheck restores prepaid Wi-Fi time when two enrolled probes corroborate an outage on the subscriber’s network. The first milestone is an executable reference policy for credit calculation.

Run `node --test` with Node.js 20 or newer.

## Credit policy

A plan has a network, an activation time, and a paid-through time. All times are integer Unix seconds and intervals include their start and exclude their end. Two distinct enrolled witnesses must report the same network down. Credit equals the total length of their overlapping downtime inside the original paid period. Repeated and overlapping reports count only once.

The reference function recomputes an absolute expiry from the original paid period and the full observation history. Supply verified observations only. The function does not authenticate reporters. The live milestone requires signed probe evidence, a Lasna reaction, a destination callback, and a test access controller enforcing the credited expiry. The tests use synthetic observations.
