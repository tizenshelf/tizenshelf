# Which TVs work

This page tells on which Tizen versions TizenShelf is tested, how, and when.
Only what is on this page is proven.

## The tests

- **TV**: a Samsung TV in a home network, with the installer and Samsung's
  certificate.
- **Emulator**: Samsung's TV emulator image of that Tizen version. The test
  installs the store and opens it. Then it installs an app, opens it, updates
  it (the app keeps its data) and removes it. Then the store updates itself.
  The emulator uses a test certificate, not Samsung's certificate, and a test
  catalog. It does not test video playback.

## Results

| Tizen version | Result in 0.9 | How it is tested                                                                                                               | Date       |
| ------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| 10            | Works         | Emulator, also: two updates of the store in a row, the way back from a store update that does not start, removal of TizenShelf | 2026-12-12 |
| 9             | Works         | TV (2026-12-02) and emulator                                                                                                   | 2026-12-12 |
| 8             | Works         | Emulator                                                                                                                       | 2026-12-12 |
| 7             | Works         | Emulator                                                                                                                       | 2026-12-12 |
| 6.5           | Works         | Emulator                                                                                                                       | 2026-12-12 |
| 6.0           | Works         | Emulator. The store updates itself from 0.9.0 on; an update from an older version needs one TV restart                         | 2026-12-13 |
| 5.5           | Works         | Emulator                                                                                                                       | 2026-12-13 |
| 5.0           | Works         | Emulator                                                                                                                       | 2026-12-12 |
| 4.0           | Works         | Emulator                                                                                                                       | 2026-12-13 |
| 3.0           | Works         | Emulator                                                                                                                       | 2026-12-13 |

## Help with a TV test

A test on a real TV helps more than anything else, also when everything works.
Use the
[TV test report](https://github.com/tizenshelf/tizenshelf/issues/new?template=tv-test.yml).
