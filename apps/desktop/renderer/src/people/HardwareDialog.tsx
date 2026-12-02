/**
 * "Show more" on a Computer card (M6.32): the PC's hardware in detail, about what CPU-Z shows.
 * Four headline tiles (processor, memory, graphics, storage) for comparing PCs at a glance, then
 * a tab for each part. The report is asked for when the dialog opens, and again every few
 * seconds while there is none yet (this PC still reading it, or a colleague's arriving).
 */
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  makeStyles,
  mergeClasses,
  MessageBar,
  MessageBarBody,
  Spinner,
  Tab,
  TabList,
  Text,
  tokens,
} from '@fluentui/react-components';
import {
  Board20Regular,
  Checkmark16Regular,
  Copy16Regular,
  DeveloperBoard20Regular,
  Desktop20Regular,
  HardDrive20Regular,
  Info20Regular,
  Ram20Regular,
  Video20Regular,
  Window20Regular,
} from '@fluentui/react-icons';
import type { HardwareView } from '@officemesh/protocol/ipc';
import { relativeAgo } from '../format.ts';
import { core } from '../state.ts';
import { strings } from '../strings.ts';
import { hardwareTabs, hardwareText, hardwareTiles, type HardwareTab } from './hardwareSections.ts';

const POLL_MS = 3_000;

const useStyles = makeStyles({
  surface: { maxWidth: '880px', width: '100%' },
  content: {
    display: 'flex',
    flexDirection: 'column',
    rowGap: tokens.spacingVerticalM,
    maxHeight: 'min(70vh, 640px)',
    overflowY: 'auto',
    userSelect: 'text',
  },
  // With a report, one height for every tab: a centred dialog would jump as tabs change.
  contentFixed: { height: 'min(70vh, 640px)' },
  sub: { color: tokens.colorNeutralForeground3, marginTop: tokens.spacingVerticalXXS },
  tiles: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
    gap: tokens.spacingHorizontalS,
  },
  tile: {
    display: 'flex',
    flexDirection: 'column',
    rowGap: '2px',
    padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalM}`,
    borderRadius: tokens.borderRadiusMedium,
    background: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    minWidth: 0,
  },
  tileLabel: {
    display: 'flex',
    alignItems: 'center',
    columnGap: tokens.spacingHorizontalXS,
    color: tokens.colorNeutralForeground3,
  },
  tileValue: { fontVariantNumeric: 'tabular-nums' },
  tileNote: {
    color: tokens.colorNeutralForeground2,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  panel: {
    display: 'flex',
    flexDirection: 'column',
    rowGap: tokens.spacingVerticalL,
    minHeight: '300px',
    paddingTop: tokens.spacingVerticalS,
  },
  groups: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
    gap: tokens.spacingHorizontalL,
    alignItems: 'start',
  },
  group: {
    display: 'flex',
    flexDirection: 'column',
    rowGap: tokens.spacingVerticalS,
    padding: tokens.spacingHorizontalM,
    borderRadius: tokens.borderRadiusMedium,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    minWidth: 0,
  },
  groupTitle: { color: tokens.colorNeutralForeground2 },
  facts: {
    display: 'grid',
    gridTemplateColumns: 'minmax(110px, max-content) 1fr',
    columnGap: tokens.spacingHorizontalL,
    rowGap: tokens.spacingVerticalXS,
    margin: 0,
    '& dt': { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
    '& dd': { margin: 0, minWidth: 0, overflowWrap: 'anywhere', whiteSpace: 'pre-line' },
  },
  single: { gridColumn: '1 / -1' },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
  empty: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: '200px',
  },
});

const TILE_ICONS = {
  cpu: <DeveloperBoard20Regular />,
  memory: <Ram20Regular />,
  graphics: <Video20Regular />,
  storage: <HardDrive20Regular />,
};

const TAB_ICONS: Record<HardwareTab['id'], ReactElement> = {
  cpu: <DeveloperBoard20Regular />,
  board: <Board20Regular />,
  memory: <Ram20Regular />,
  graphics: <Video20Regular />,
  storage: <HardDrive20Regular />,
  devices: <Desktop20Regular />,
  system: <Window20Regular />,
};

/**
 * `userId` absent: this PC (the welcome page). `online` false says a colleague's report is from
 * the last time their PC was seen.
 */
export function HardwareDialog({
  userId,
  name,
  online = true,
  onClose,
}: {
  userId?: string | undefined;
  name?: string | undefined;
  online?: boolean;
  onClose: () => void;
}) {
  const s = useStyles();
  const h = strings.hardware;
  const [view, setView] = useState<HardwareView | undefined>();
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<HardwareTab['id']>('cpu');
  const [copied, setCopied] = useState(false);

  const hasReport = view?.report !== undefined;
  useEffect(() => {
    let live = true;
    const ask = () =>
      void core
        .invoke('hardware.get', userId ? { userId } : {})
        .then((v) => live && (setView(v), setFailed(false)))
        .catch(() => live && setFailed(true));
    ask();
    // Nothing yet: keep asking (this PC finishes reading in seconds, a colleague's comes with
    // their next `hello`). Once there is a report, it stays as it is while the dialog is open.
    const timer = hasReport ? undefined : window.setInterval(ask, POLL_MS);
    return () => {
      live = false;
      if (timer) window.clearInterval(timer);
    };
  }, [userId, hasReport]);

  const report = view?.report;
  const tiles = useMemo(() => (report ? hardwareTiles(report) : []), [report]);
  const tabs = useMemo(() => (report ? hardwareTabs(report) : []), [report]);
  const current = tabs.find((t) => t.id === tab) ?? tabs[0];
  const title = userId && name ? h.title(name) : h.ownTitle;

  const copy = () => {
    if (!report) return;
    void navigator.clipboard
      ?.writeText(hardwareText(title, report))
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2_000);
      })
      .catch(() => {});
  };

  let body;
  if (!view && !failed) {
    body = (
      <div className={s.empty}>
        <Spinner size="small" label={h.loading} />
      </div>
    );
  } else if (!report) {
    const message = failed ? h.ownUnavailable : view?.self ? h.readingOwn : h.notReported;
    body = (
      <MessageBar intent="info" icon={<Info20Regular />} data-testid="hardware-empty">
        <MessageBarBody>{message}</MessageBarBody>
      </MessageBar>
    );
  } else {
    body = (
      <>
        {!view?.self && !online && (
          <MessageBar intent="info" data-testid="hardware-offline">
            <MessageBarBody>{h.offlineNote}</MessageBarBody>
          </MessageBar>
        )}
        <div className={s.tiles}>
          {tiles.map((tile) => (
            <div key={tile.id} className={s.tile} data-testid={`hardware-tile-${tile.id}`}>
              <Text size={200} className={s.tileLabel}>
                {TILE_ICONS[tile.id]}
                {tile.label}
              </Text>
              <Text size={400} weight="semibold" className={s.tileValue}>
                {tile.value}
              </Text>
              {tile.note && tile.note !== tile.value && (
                <Text size={200} className={s.tileNote} title={tile.note}>
                  {tile.note}
                </Text>
              )}
            </div>
          ))}
        </div>
        <TabList
          selectedValue={current?.id}
          onTabSelect={(_e, d) => setTab(d.value as HardwareTab['id'])}
          size="small"
        >
          {tabs.map((t) => (
            <Tab
              key={t.id}
              value={t.id}
              icon={TAB_ICONS[t.id]}
              data-testid={`hardware-tab-${t.id}`}
            >
              {t.title}
            </Tab>
          ))}
        </TabList>
        {current && (
          <div className={s.panel} role="tabpanel" data-testid={`hardware-panel-${current.id}`}>
            <div className={s.groups}>
              {current.groups.map((group, i) => (
                <section key={`${group.title ?? ''}${i}`} className={s.group}>
                  {group.title && (
                    <Text weight="semibold" size={300} className={s.groupTitle}>
                      {group.title}
                    </Text>
                  )}
                  <dl className={s.facts}>
                    {group.rows.map((row, j) =>
                      row.value ? (
                        <div key={j} style={{ display: 'contents' }}>
                          <dt>{row.label}</dt>
                          <dd className={row.mono ? s.mono : undefined}>{row.value}</dd>
                        </div>
                      ) : (
                        <dd key={j} className={s.single}>
                          {row.label}
                        </dd>
                      ),
                    )}
                  </dl>
                </section>
              ))}
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <Dialog open onOpenChange={(_e, d) => !d.open && onClose()}>
      <DialogSurface className={s.surface} data-testid="hardware-dialog">
        <DialogBody>
          <DialogTitle>
            {title}
            {report && (
              <Text as="p" block size={200} className={s.sub} data-testid="hardware-read-at">
                {h.readAt(relativeAgo(report.at))}
              </Text>
            )}
          </DialogTitle>
          <DialogContent className={mergeClasses(s.content, report && s.contentFixed)}>
            {body}
          </DialogContent>
          <DialogActions>
            {report && (
              <Button
                icon={copied ? <Checkmark16Regular /> : <Copy16Regular />}
                onClick={copy}
                data-testid="hardware-copy"
              >
                {copied ? h.copied : h.copy}
              </Button>
            )}
            <Button appearance="primary" onClick={onClose} data-testid="hardware-close">
              {h.close}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
