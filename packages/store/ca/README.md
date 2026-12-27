# roots.pem

The root certificates that the store brings to the TV. A TV never gets new ones:
Tizen 5.5 has Node 4 with a list from 2016, and Tizen 6.0 has Node 12.

- On Node 4 the store uses this list from the start.
- On a newer Node the store uses the TV's own list. When that list does not know
  a server, the store uses both lists for all requests, until the service ends.

The list is the one that Node ships, which is Mozilla's, and the roots that
servers use before Node has them. Renew it before each release, with the newest
Node, because a store in use can get a new list only over https:

    node packages/store/ca/renew.mjs
