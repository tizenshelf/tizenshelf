// The Home status strip: Now / Next / last finished time / quiet hours, or "All apps are up to date".
// Written for TizenShelf (GPL-3.0).

import { h, type VNode } from "preact";
import type { StoreState } from "./api";
import { entryById, timeText, versionOf } from "./entry-info";
import { addCss } from "./css";
import { addStrings, t } from "./i18n";
import { Icon } from "./icons";
import { AppIcon, Panel } from "./kit";
import { RunLine } from "./loading";
import type { LiveJob } from "./state";
import { colors, spanW, hang } from "./tokens";

addStrings({
  "home.now": "Now",
  "home.next": "Next",
  "home.upToDate": "All apps are up to date",
  "home.updated": "Updated",
  "home.installedDone": "Installed",
  "home.quiet": "Quiet from {time}"
});

// Every piece sits directly in the strip, so the flex layout can share out the room: when the strip
// is full, the version numbers give way first, then the app names (each keeps its first letters and
// ends in an ellipsis; My apps has them in full), then the quiet-hours note. The rest keeps its size.
addCss(
  ".os-strip{display:flex;align-items:center;overflow:hidden;padding:0 28px;font-size:26px;white-space:nowrap}" +
    ".os-strip>*{flex:none}" +
    ".os-strip>*+*{margin-left:16px}" +
    ".os-strip .k{font-size:20px;font-weight:800;letter-spacing:.09em;text-transform:uppercase;color:" +
    colors.muted +
    "}" +
    ".os-strip .nm{flex:0 1 auto;min-width:60px;max-width:260px;overflow:hidden;text-overflow:ellipsis;font-weight:700}" +
    ".os-strip .v{flex:0 3 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}" +
    ".os-strip .os-appicon{border-radius:12px !important;box-shadow:none !important}" +
    ".os-strip .sep{width:2px;height:36px;border-radius:1px;background:" +
    colors.overlay +
    "}" +
    ".os-strip>.sep{margin:0 30px}" +
    ".os-bar{width:150px;height:8px;border-radius:4px;background:" +
    colors.overlay +
    ";overflow:hidden}" +
    ".os-strip .os-run{height:8px;border-radius:4px}" +
    ".os-bar b{display:block;height:100%;border-radius:4px;background:" +
    colors.focus +
    "}" +
    ".os-strip>.qh{flex:0 1 auto;min-width:0;overflow:hidden;margin-left:auto;padding-left:24px;display:flex;align-items:center;font-size:22px;color:" +
    colors.muted +
    "}" +
    ".os-strip .qh>*+*{margin-left:10px}" +
    ".os-strip .qh .os-ic{flex:none}" +
    ".os-strip .qh>.v{min-width:0;overflow:hidden;text-overflow:ellipsis}"
);

/** The app's icon and name, two pieces of the strip. */
function appBit(id: string, name: string): VNode[] {
  return [
    <AppIcon key={"i" + id} id={id} name={name} size={44} />,
    <b key={"n" + id} class="nm" data-trunc="1">
      {name}
    </b>
  ];
}

export function StatusStrip(props: {
  state: StoreState;
  jobs: Record<string, LiveJob>;
  y: number;
}): VNode | null {
  const state = props.state;
  const name = (id: string): string => entryById(state, id)?.name ?? id;
  const version = (id: string): string => {
    const entry = entryById(state, id);
    return entry ? versionOf(entry) : "";
  };
  const running = state.queue.find((job) => job.state === "running");
  const queued = state.queue.find((job) => job !== running);
  const last = state.apps
    .slice()
    .sort((a, b) => Date.parse(b.installedAt) - Date.parse(a.installedAt))
    .shift();
  if (!running && !queued && !last) return null;
  // a step that reports no percent (signing, installing) runs the line instead of a stuck bar
  const percent = running
    ? ((props.jobs[running.entryId] as LiveJob | undefined)?.percent ?? running.percent)
    : undefined;
  const quiet = state.settings.quietStart;
  const box = hang(184, spanW(12), 28);
  return (
    <Panel x={box.x} y={props.y} w={box.w} h={80} corner="strip" class="os-strip">
      {running
        ? [
            <span key="nk" class="k" style={{ color: colors.focus }}>
              {t("home.now")}
            </span>,
            ...appBit(running.entryId, name(running.entryId)),
            <span key="nv" class="os-mu v" data-trunc="1">
              {version(running.entryId)}
            </span>,
            percent === undefined ? (
              <RunLine key="nb" width={150} />
            ) : (
              <span key="nb" class="os-bar">
                <b style={{ width: String(percent) + "%" }} />
              </span>
            ),
            percent === undefined ? null : (
              <span key="np" style={{ color: colors.focus, fontWeight: 700 }}>
                {Math.round(percent)}%
              </span>
            )
          ]
        : [
            <span key="ok" style={{ color: colors.text2 }}>
              <Icon name="check" size={30} />
            </span>,
            <span key="okt" style={{ color: colors.text2 }}>
              {t("home.upToDate")}
            </span>
          ]}
      {queued
        ? [
            <span key="qs" class="sep" />,
            <span key="qk" class="k">
              {t("home.next")}
            </span>,
            ...appBit(queued.entryId, name(queued.entryId)),
            <span key="qv" class="os-mu v" data-trunc="1">
              {version(queued.entryId)}
            </span>
          ]
        : null}
      {last
        ? [
            <span key="ls" class="sep" />,
            <span key="lk" class="k">
              {timeText(last.installedAt)}
            </span>,
            ...appBit(last.entryId, name(last.entryId)),
            <span key="lt" style={{ color: colors.ok, fontWeight: 700 }}>
              {last.previous ? t("home.updated") : t("home.installedDone")}
            </span>
          ]
        : null}
      {quiet ? (
        <span class="qh">
          <Icon name="moon" size={24} />
          <span class="v" data-trunc="1">
            {t("home.quiet", { time: quiet })}
          </span>
        </span>
      ) : null}
    </Panel>
  );
}
