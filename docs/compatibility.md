# Which TVs work

TizenShelf is for Samsung TVs with Tizen 3.0 or newer: TVs from 2017 on.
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

The tests ran on TizenShelf 0.9.

| Tizen version | Result                                    | How it is tested                                                                                                               | Date       |
| ------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| 10            | Works on the emulator. Not tested on a TV | Emulator, also: two updates of the store in a row, the way back from a store update that does not start, removal of TizenShelf | 2026-12-12 |
| 9             | Works                                     | TV (2026-12-02) and emulator                                                                                                   | 2026-12-12 |
| 8             | Works on the emulator. Not tested on a TV | Emulator                                                                                                                       | 2026-12-12 |
| 7             | Works on the emulator. Not tested on a TV | Emulator                                                                                                                       | 2026-12-12 |
| 6.5           | Works on the emulator. Not tested on a TV | Emulator                                                                                                                       | 2026-12-12 |
| 6.0           | Works on the emulator. Not tested on a TV | Emulator. The store updates itself from 0.9.0 on; an update from an older version needs one TV restart                         | 2026-12-13 |
| 5.5           | Works on the emulator. Not tested on a TV | Emulator                                                                                                                       | 2026-12-13 |
| 5.0           | Works on the emulator. Not tested on a TV | Emulator                                                                                                                       | 2026-12-12 |
| 4.0           | Works on the emulator. Not tested on a TV | Emulator                                                                                                                       | 2026-12-13 |
| 3.0           | Works on the emulator. Not tested on a TV | Emulator                                                                                                                       | 2026-12-13 |

## 2018 TVs

The emulator is not a TV, and Samsung says this about 2018 TVs: "The
application installed through your SDK will not be shown and is deleted when
the TV device is rebooted." The statement is on Samsung's page
[Known issue 2018](https://developer.samsung.com/tizen/Smart-TV/FAQ/Smart-TV/Known-issue-2018.html).
Nobody has tested this with TizenShelf.

## Help with a TV test

A test on a real TV helps more than anything else, also when everything works.
Use the
[TV test report](https://github.com/tizenshelf/tizenshelf/issues/new?template=tv-test.yml).
