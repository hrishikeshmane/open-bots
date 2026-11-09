/**
 * The primitives gallery (dev only, ./register.ts): every bot-ui primitive in every state, in the
 * app's theme, so their motion is reviewed in one place. Each trigger has a `cg-*` test id for the
 * motion QA script. Overlays portal to <body> as in the app; the theme comes from the app.
 */
import { AlertDialog, AlertDialogClose, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogPopup, AlertDialogTitle } from "@open-bots/bot-ui/components/alert-dialog";
import { Alert, AlertDescription, AlertTitle } from "@open-bots/bot-ui/components/alert";
import { AnimatedHeight } from "@open-bots/bot-ui/components/AnimatedHeight";
import { Autocomplete, AutocompleteInput, AutocompleteItem, AutocompleteList, AutocompletePopup } from "@open-bots/bot-ui/components/autocomplete";
import { Badge } from "@open-bots/bot-ui/components/badge";
import { Button } from "@open-bots/bot-ui/components/button";
import { Checkbox } from "@open-bots/bot-ui/components/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@open-bots/bot-ui/components/collapsible";
import { Combobox, ComboboxInput, ComboboxItem, ComboboxList, ComboboxPopup } from "@open-bots/bot-ui/components/combobox";
import { ContextMenu, ContextMenuTrigger } from "@open-bots/bot-ui/components/context-menu";
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle, DialogTrigger } from "@open-bots/bot-ui/components/dialog";
import { Drawer, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle } from "@open-bots/bot-ui/components/drawer";
import { Input } from "@open-bots/bot-ui/components/input";
import { Kbd, KbdGroup } from "@open-bots/bot-ui/components/kbd";
import { Label } from "@open-bots/bot-ui/components/label";
import { Menu, MenuCheckboxItem, MenuGroupLabel, MenuItem, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuShortcut, MenuSub, MenuSubPopup, MenuSubTrigger, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { MorphIcon, type MorphIconProps } from "@open-bots/bot-ui/components/MorphIcon";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "@open-bots/bot-ui/components/popover";
import { PreviewCard, PreviewCardPopup, PreviewCardTrigger } from "@open-bots/bot-ui/components/preview-card";
import { Radio, RadioGroup } from "@open-bots/bot-ui/components/radio-group";
import { ScrollArea } from "@open-bots/bot-ui/components/scroll-area";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { Separator } from "@open-bots/bot-ui/components/separator";
import { Sheet, SheetPopup, SheetTitle } from "@open-bots/bot-ui/components/sheet";
import { Skeleton } from "@open-bots/bot-ui/components/skeleton";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { Textarea } from "@open-bots/bot-ui/components/textarea";
import { Toggle } from "@open-bots/bot-ui/components/toggle";
import { ToggleGroup, ToggleGroupItem } from "@open-bots/bot-ui/components/toggle-group";
import { anchoredToastManager } from "@open-bots/bot-ui/components/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@open-bots/bot-ui/components/tooltip";
import { ChevronDownIcon, CopyIcon, MoreHorizontalIcon, PlusIcon } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { toast } from "~/lib/toast";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";

const BUTTON_VARIANTS = ["default", "secondary", "outline", "ghost", "ghost-muted", "destructive", "destructive-outline", "link"] as const;
const BUTTON_SIZES = ["xs", "sm", "default", "lg"] as const;
const BADGE_VARIANTS = ["default", "secondary", "outline", "info", "success", "warning", "error"] as const;
const ALERT_VARIANTS = ["default", "info", "success", "warning", "error"] as const;
// lucide's Copy and Check nodes (bot-web has lucide-react, not lucide): MorphIcon pops the change.
const COPY_NODE: MorphIconProps["icon"] = [
  ["rect", { height: "14", rx: "2", ry: "2", width: "14", x: "8", y: "8" }],
  ["path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" }],
];
const CHECK_NODE: MorphIconProps["icon"] = [["path", { d: "M20 6 9 17l-5-5" }]];
const FRUITS = ["Apple", "Banana", "Cherry", "Grape", "Lemon", "Mango", "Peach"] as const;

function Row(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <h3 className="text-xs text-muted-foreground">{props.title}</h3>
      <div className="flex flex-wrap items-center gap-3">{props.children}</div>
    </div>
  );
}

function Buttons() {
  return (
    <>
      {BUTTON_VARIANTS.map((variant) => (
        <Row key={variant} title={`Button ${variant}: sizes, disabled, icon, loading`}>
          {BUTTON_SIZES.map((size) => (
            <Button data-testid={`cg-button-${variant}-${size}`} key={size} size={size} variant={variant}>
              {size}
            </Button>
          ))}
          <Button disabled variant={variant}>
            Disabled
          </Button>
          <Button aria-label="Add" size="icon" variant={variant}>
            <PlusIcon />
          </Button>
          <Button disabled variant={variant}>
            <Spinner /> Saving
          </Button>
        </Row>
      ))}
      <Row title="Raw buttons with the press and press-hold utilities">
        <button className="press rounded-full bg-control px-4 py-1.5 text-sm" data-testid="cg-press" type="button">
          press
        </button>
        <button className="press-hold rounded-full bg-control px-4 py-1.5 text-sm" data-testid="cg-press-hold" type="button">
          press-hold
        </button>
      </Row>
    </>
  );
}

function Toggles() {
  const [on, setOn] = useState(false);
  return (
    <>
      <Row title="Switch: off, on, small, disabled, mixed">
        <Switch checked={on} data-testid="cg-switch" onCheckedChange={setOn} />
        <Switch defaultChecked data-testid="cg-switch-on" />
        <Switch data-testid="cg-switch-sm" size="sm" />
        <Switch disabled />
        <Switch defaultChecked disabled />
        <Switch mixed />
        <Label className="gap-2">
          <Switch data-testid="cg-switch-label" /> With a label
        </Label>
      </Row>
      <Row title="Checkbox: off, on, indeterminate, disabled">
        <Checkbox data-testid="cg-checkbox" />
        <Checkbox defaultChecked />
        <Checkbox indeterminate />
        <Checkbox disabled />
        <Label className="gap-2">
          <Checkbox data-testid="cg-checkbox-label" /> With a label
        </Label>
      </Row>
      <Row title="Radio group">
        <RadioGroup className="flex gap-4" defaultValue="a">
          {["a", "b", "c"].map((value) => (
            <Label className="gap-2" key={value}>
              <Radio data-testid={`cg-radio-${value}`} value={value} /> Option {value.toUpperCase()}
            </Label>
          ))}
        </RadioGroup>
      </Row>
      <Row title="Toggle and toggle group">
        <Toggle aria-label="Bold" data-testid="cg-toggle">
          B
        </Toggle>
        <ToggleGroup defaultValue={["day"]}>
          {["day", "week", "month"].map((value) => (
            <ToggleGroupItem data-testid={`cg-toggle-group-${value}`} key={value} value={value}>
              {value}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Row>
    </>
  );
}

function Fields() {
  return (
    <>
      <Row title="Input, textarea: empty, filled, disabled, invalid">
        <Input aria-label="Empty" className="w-48" data-testid="cg-input" placeholder="Placeholder" />
        <Input aria-label="Filled" className="w-48" defaultValue="Filled" />
        <Input aria-label="Disabled" className="w-48" disabled placeholder="Disabled" />
        <Input aria-invalid aria-label="Invalid" className="w-48" defaultValue="Invalid" />
        <Textarea aria-label="Notes" className="w-64" data-testid="cg-textarea" placeholder="A few lines" />
      </Row>
      <Row title="Keycaps">
        <Kbd>⌘</Kbd>
        <KbdGroup>
          <Kbd>⌘</Kbd>
          <Kbd>K</Kbd>
        </KbdGroup>
        <Kbd>Esc</Kbd>
      </Row>
    </>
  );
}

function AnchoredPopups() {
  const [mode, setMode] = useState("comfortable");
  const [sounds, setSounds] = useState(true);
  const [beta, setBeta] = useState(false);
  return (
    <>
      <Row title="Menu (with a submenu, checkbox, switch and radio items), context menu">
        <Menu>
          <MenuTrigger render={<Button data-testid="cg-menu-trigger" variant="outline" />}>
            Menu <ChevronDownIcon />
          </MenuTrigger>
          <MenuPopup align="start" data-testid="cg-menu">
            <MenuItem data-testid="cg-menu-first">
              <CopyIcon /> Copy link
              <MenuShortcut>⌘C</MenuShortcut>
            </MenuItem>
            <MenuItem>Rename</MenuItem>
            <MenuSub>
              <MenuSubTrigger data-testid="cg-menu-sub">More</MenuSubTrigger>
              <MenuSubPopup>
                <MenuItem>Archive</MenuItem>
                <MenuItem>Export</MenuItem>
              </MenuSubPopup>
            </MenuSub>
            <MenuSeparator />
            <MenuCheckboxItem checked={sounds} onCheckedChange={setSounds}>
              Sounds
            </MenuCheckboxItem>
            <MenuCheckboxItem checked={beta} data-testid="cg-menu-switch" onCheckedChange={setBeta} variant="switch">
              Beta features
            </MenuCheckboxItem>
            <MenuSeparator />
            <MenuRadioGroup onValueChange={setMode} value={mode}>
              <MenuGroupLabel>Density</MenuGroupLabel>
              <MenuRadioItem value="comfortable">Comfortable</MenuRadioItem>
              <MenuRadioItem value="compact">Compact</MenuRadioItem>
            </MenuRadioGroup>
            <MenuSeparator />
            <MenuItem variant="destructive">Delete</MenuItem>
          </MenuPopup>
        </Menu>
        <Menu>
          <MenuTrigger render={<Button aria-label="More" data-testid="cg-menu-icon" size="icon" variant="ghost" />}>
            <MoreHorizontalIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem>Pin</MenuItem>
            <MenuItem>Hide</MenuItem>
          </MenuPopup>
        </Menu>
        <ContextMenu>
          <ContextMenuTrigger className="grid h-16 w-56 place-items-center rounded-xl bg-control text-xs text-muted-foreground" data-testid="cg-context">
            Right-click here
          </ContextMenuTrigger>
          <MenuPopup>
            <MenuItem>Reply</MenuItem>
            <MenuItem>Copy text</MenuItem>
          </MenuPopup>
        </ContextMenu>
      </Row>
      <Row title="Popover, tooltips (neighbours open at once), preview card">
        <Popover>
          <PopoverTrigger render={<Button data-testid="cg-popover-trigger" variant="outline" />}>Popover</PopoverTrigger>
          <PopoverPopup align="start" className="max-w-72" data-testid="cg-popover">
            <PopoverTitle className="text-sm font-medium">About apps</PopoverTitle>
            <p className="mt-1 text-[13px] text-muted-foreground">A Bot gets an app only when you give it one.</p>
          </PopoverPopup>
        </Popover>
        <div className="flex gap-1">
          {["Bold", "Italic", "Link"].map((label) => (
            <Tooltip key={label}>
              <TooltipTrigger render={<Button aria-label={label} data-testid={`cg-tooltip-${label.toLowerCase()}`} size="icon" variant="ghost" />}>{label[0]}</TooltipTrigger>
              <TooltipPopup>{label}</TooltipPopup>
            </Tooltip>
          ))}
        </div>
        <PreviewCard>
          <PreviewCardTrigger className="text-sm underline underline-offset-2" data-testid="cg-preview-trigger" href="#preview">
            Hover for a preview
          </PreviewCardTrigger>
          <PreviewCardPopup className="w-64 p-3 text-sm">A preview card: hover, then wait.</PreviewCardPopup>
        </PreviewCard>
      </Row>
      <Row title="Select, combobox, autocomplete">
        <Select defaultValue="Apple" items={FRUITS.map((value) => ({ label: value, value }))}>
          <SelectTrigger aria-label="Fruit" className="w-44" data-testid="cg-select-trigger">
            <SelectValue />
          </SelectTrigger>
          <SelectPopup data-testid="cg-select">
            {FRUITS.map((fruit) => (
              <SelectItem key={fruit} value={fruit}>
                {fruit}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <Combobox items={FRUITS}>
          <ComboboxInput aria-label="Search fruit" className="w-48" data-testid="cg-combobox" placeholder="Combobox" />
          <ComboboxPopup>
            <ComboboxList>
              {(item: string) => (
                <ComboboxItem key={item} value={item}>
                  {item}
                </ComboboxItem>
              )}
            </ComboboxList>
          </ComboboxPopup>
        </Combobox>
        <Autocomplete items={FRUITS}>
          <AutocompleteInput aria-label="Autocomplete fruit" className="w-48" data-testid="cg-autocomplete" placeholder="Autocomplete" />
          <AutocompletePopup>
            <AutocompleteList>
              {(item: string) => (
                <AutocompleteItem key={item} value={item}>
                  {item}
                </AutocompleteItem>
              )}
            </AutocompleteList>
          </AutocompletePopup>
        </Autocomplete>
      </Row>
    </>
  );
}

function Modals() {
  const [alert, setAlert] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [drawer, setDrawer] = useState<"bottom" | "end" | null>(null);
  // The side outlives the open state, so a closing drawer leaves the way it came.
  const [side, setSide] = useState<"bottom" | "end">("bottom");
  return (
    <Row title="Dialog, alert dialog, sheet (tablet panel), drawers (phone sheet, tablet drawer)">
      <Dialog>
        <DialogTrigger render={<Button data-testid="cg-dialog-trigger" variant="outline" />}>Dialog</DialogTrigger>
        <DialogPopup className="max-w-md" data-testid="cg-dialog">
          <DialogHeader>
            <DialogTitle>Rename Bot</DialogTitle>
            <DialogDescription>Pick a short name people will recognise.</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <Input aria-label="Name" defaultValue="Research Analyst" />
          </DialogPanel>
          <DialogFooter>
            <DialogClose render={<Button variant="ghost" />}>Cancel</DialogClose>
            <DialogClose render={<Button data-testid="cg-dialog-save" />}>Save</DialogClose>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
      <Button data-testid="cg-alert-trigger" onClick={() => setAlert(true)} variant="destructive-outline">
        Alert dialog
      </Button>
      <AlertDialog onOpenChange={setAlert} open={alert}>
        <AlertDialogPopup data-testid="cg-alert">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this Bot?</AlertDialogTitle>
            <AlertDialogDescription>Its chats and memory go too.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>Keep</AlertDialogClose>
            <AlertDialogClose render={<Button variant="destructive" />}>Delete</AlertDialogClose>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
      <Button data-testid="cg-sheet-trigger" onClick={() => setSheet(true)} variant="outline">
        Sheet
      </Button>
      <Sheet onOpenChange={setSheet} open={sheet}>
        <SheetPopup data-testid="cg-sheet" side="right" transitionDurationMs={300}>
          <div className="p-5">
            <SheetTitle>Details</SheetTitle>
            <p className="mt-2 text-sm text-muted-foreground">The tablet's Bot panel uses this sheet.</p>
          </div>
        </SheetPopup>
      </Sheet>
      <Button data-testid="cg-drawer-bottom-trigger" onClick={() => {
          setSide("bottom");
          setDrawer("bottom");
        }} variant="outline">
        Bottom drawer
      </Button>
      <Button data-testid="cg-drawer-end-trigger" onClick={() => {
          setSide("end");
          setDrawer("end");
        }} variant="outline">
        End drawer
      </Button>
      <Drawer onOpenChange={(open) => setDrawer(open ? side : null)} open={drawer !== null} swipeDirection={side === "end" ? "right" : "down"}>
        <DrawerPopup className={side === "bottom" ? "max-h-[92dvh]" : undefined} data-testid="cg-drawer" side={side}>
          {side === "bottom" ? <DrawerHandle /> : null}
          <DrawerTitle className="px-5 pt-3 pb-1 text-base font-semibold text-strong">Row actions</DrawerTitle>
          <DrawerContent className="grid gap-1 px-3 pb-6">
            {["Pin", "Rename", "Hide"].map((label) => (
              <button className="press min-h-11 rounded-xl px-3 text-start hover:bg-row-hover" key={label} onClick={() => setDrawer(null)} type="button">
                {label}
              </button>
            ))}
          </DrawerContent>
        </DrawerPopup>
      </Drawer>
    </Row>
  );
}

function Feedback() {
  const copyRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Row title="Toasts">
        <Button data-testid="cg-toast-info" onClick={() => toast({ title: "Copied the link" })} variant="outline">
          Info toast
        </Button>
        <Button data-testid="cg-toast-success" onClick={() => toast({ type: "success", title: "Saved", description: "Research Analyst has the new name." })} variant="outline">
          Success with a line
        </Button>
        <Button data-testid="cg-toast-error" onClick={() => toast({ type: "error", title: "Couldn't reach the server" })} variant="outline">
          Error toast
        </Button>
        <Button data-testid="cg-toast-action" onClick={() => toast({ title: "Bot hidden", actionProps: { children: "Undo" } })} variant="outline">
          With Undo
        </Button>
        <Button data-testid="cg-toast-anchored" onClick={() => {
            // bot-ui anchoredCopyToast.ts's options: a tooltip-style "Copied!" on the button for a second.
            if (copyRef.current) anchoredToastManager.add({ data: { tooltipStyle: true }, positionerProps: { anchor: copyRef.current }, timeout: 1_000, title: "Copied!" });
          }} ref={copyRef} variant="outline">
          Copy (anchored toast)
        </Button>
      </Row>
      <Row title="Spinner sizes, skeleton shapes">
        <Spinner data-testid="cg-spinner" size="xs" />
        <Spinner size="sm" />
        <Spinner size="md" tone="muted" />
        <Spinner size="lg" />
        <Skeleton className="h-4 w-40" data-testid="cg-skeleton" />
        <Skeleton className="h-10 w-28" shape="card" />
        <Skeleton className="size-9" shape="pill" />
      </Row>
      <Row title="Badges">
        {BADGE_VARIANTS.map((variant) => (
          <Badge key={variant} variant={variant}>
            {variant}
          </Badge>
        ))}
      </Row>
      <div className="grid gap-2 sm:grid-cols-2">
        {ALERT_VARIANTS.map((variant) => (
          <Alert key={variant} variant={variant}>
            <AlertTitle>Alert {variant}</AlertTitle>
            <AlertDescription>One short line about what happened.</AlertDescription>
          </Alert>
        ))}
      </div>
    </>
  );
}

function Disclosure() {
  const [lines, setLines] = useState(2);
  const [copied, setCopied] = useState(false);
  return (
    <>
      <Row title="Collapsible">
        <Collapsible className="w-80 rounded-xl bg-control/60 px-3 py-2">
          <CollapsibleTrigger className="flex w-full items-center justify-between text-sm" data-testid="cg-collapsible">
            Advanced settings <ChevronDownIcon className="size-4" />
          </CollapsibleTrigger>
          <CollapsiblePanel data-testid="cg-collapsible-panel">
            <div className="grid gap-2 pt-2 text-[13px] text-muted-foreground">
              <p>Run on a schedule.</p>
              <p>Ask before sending email.</p>
              <p>Keep a memory of this chat.</p>
            </div>
          </CollapsiblePanel>
        </Collapsible>
      </Row>
      <Row title="Animated height (the wizard's body)">
        <div className="w-80 rounded-xl bg-control/60 px-3 py-2">
          <AnimatedHeight>
            <div className="grid gap-1 text-[13px]" data-testid="cg-animated-height">
              {Array.from({ length: lines }, (_, index) => (
                <p key={index}>Line {index + 1}</p>
              ))}
            </div>
          </AnimatedHeight>
        </div>
        <Button data-testid="cg-animated-more" onClick={() => setLines((count) => (count >= 6 ? 2 : count + 2))} size="sm" variant="outline">
          {lines >= 6 ? "Fewer lines" : "More lines"}
        </Button>
      </Row>
      <Row title="Icon morph, scroll area, separator">
        <Button
          aria-label="Copy"
          data-testid="cg-morph"
          onClick={() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1_200);
          }}
          size="icon"
          variant="outline"
        >
          <MorphIcon icon={copied ? CHECK_NODE : COPY_NODE} />
        </Button>
        <ScrollArea className="h-24 w-56 rounded-xl bg-control/60">
          <div className="grid gap-1 p-3 text-[13px]">
            {Array.from({ length: 12 }, (_, index) => (
              <p key={index}>Row {index + 1}</p>
            ))}
          </div>
        </ScrollArea>
        <Separator className="h-10" orientation="vertical" />
      </Row>
    </>
  );
}

const SECTIONS: ReadonlyArray<{ readonly id: string; readonly title: string; readonly Demo: () => ReactNode }> = [
  { id: "buttons", title: "Buttons and press", Demo: Buttons },
  { id: "toggles", title: "Switches, checkboxes, radios, toggles", Demo: Toggles },
  { id: "fields", title: "Fields", Demo: Fields },
  { id: "anchored", title: "Anchored popups", Demo: AnchoredPopups },
  { id: "modals", title: "Dialogs, sheets and drawers", Demo: Modals },
  { id: "feedback", title: "Toasts, loading, badges, alerts", Demo: Feedback },
  { id: "disclosure", title: "Disclosure and size", Demo: Disclosure },
];

export function ComponentsGalleryPage() {
  return (
    <>
      <PageHeader title="Components" />
      <PageBody>
        <div className="grid gap-8 pb-24" data-testid="components-gallery">
          {SECTIONS.map(({ id, title, Demo }) => (
            <section className="grid gap-4" data-testid={`cg-section-${id}`} id={id} key={id}>
              <h2 className="text-[15px] font-medium text-strong">{title}</h2>
              <Demo />
            </section>
          ))}
        </div>
        {/* A spot that is never under a popup: the motion script presses here to dismiss by pointer. */}
        <div aria-hidden="true" className="fixed right-1 bottom-1 size-4" data-testid="cg-outside" />
      </PageBody>
    </>
  );
}
