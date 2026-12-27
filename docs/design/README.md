# Design mockups

The screens Turnday is built towards. Take colours, type, spacing and structure from here.

| File in `mockups/` | What it is |
|---|---|
| `manager-week-v2.html` | **The main reference**: the manager's week |
| `manager-week-v2.png` | The same screen as a picture, complete, 1440 × 1500 px |
| `manager-week-v1.html` | An older version of the week |
| `housekeeper-today.html`, `-running.html`, `-done.html` | The housekeeper's phone: before, during and after a clean |

- The HTML files are templates exported from a design tool. They don't run in a browser: `support.js` is not included.
  They are not our code, so Prettier skips them (`.prettierignore`). Don't edit them.
- All data in them is invented (Housekeeper A–E). A new picture must not show real guests or staff: gitleaks can't read
  images, so check it before committing.

## Where the app differs on purpose (TURN-51)

- **Menu:** only screens that exist. Bookings comes with TURN-52, Team & availability with TURN-49, Time reports with TURN-53.
- **"Manager" in the header:** comes with the login (TURN-10).
- **The four summary cards:** TURN-11.
- **Days off:** a day without a clean shows "—", also a day off: the API doesn't send days off yet.
- **Side column and paddings:** 300 px instead of 340, a narrower name column and tighter cells, so that all seven days are in
  view beside the panels from 1280 px. On a narrower page the panels go under the grid. Where the week still doesn't fit, the
  grid scrolls sideways, with a shadow on its right edge while more days follow.
- **"Deferred" badge:** not in the mockup. It marks a clean done on a later day than the guests leave.
- **The "—" in empty cells:** the mockup's `#9AA0AB` on white has a contrast of 2.63, below the 4.5 of WCAG AA. The app
  uses the muted text colour `#555C69` (6.73).
- **Input borders:** the mockups have no input fields. The app uses `#7A8290`, because the mockup's border colour `#C9CED6`
  has a contrast of 1.58 on white and WCAG AA asks for 3 on controls.
