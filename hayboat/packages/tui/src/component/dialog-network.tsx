// hayboat: the hosts the network policy allows. Opened with /network.
import { createMemo, createSignal, onMount } from "solid-js"
import { Keymap } from "../context/keymap"
import type { TuiSettings } from "../context/runtime"
import { useTheme } from "../context/theme"
import { useDialog } from "../ui/dialog"
import { DialogPrompt } from "../ui/dialog-prompt"
import { DialogSelect } from "../ui/dialog-select"
import { useToast } from "../ui/toast"

const ADD = "\u0000add"

export function DialogNetwork(props: { settings: TuiSettings }) {
  const dialog = useDialog()
  const toast = useToast()
  const theme = useTheme().surface("dialog")
  const shortcuts = Keymap.useShortcuts()
  // Wide enough for an address beside its name and state.
  onMount(() => dialog.setSize("large"))
  const [version, setVersion] = createSignal(0)
  const [removing, setRemoving] = createSignal<string>()
  const hosts = createMemo(() => {
    version()
    return props.settings.hosts()
  })

  const options = createMemo(() => [
    { value: ADD, title: "Allow a host…", description: "a name, *.suffix or an IPv4 range, with an optional :port" },
    ...hosts().map((host) => {
      const confirming = removing() === host.entry
      return {
        value: host.entry,
        title: confirming ? `Press ${shortcuts.get("stash.delete")} again to remove ${host.entry}` : host.entry,
        bg: confirming ? theme.background.action.destructive.focused : undefined,
        fg: confirming ? theme.text.action.destructive.focused : undefined,
        footer: host.from,
      }
    }),
  ])

  return (
    <DialogSelect
      title="Allowed hosts"
      options={options()}
      onMove={() => setRemoving(undefined)}
      onSelect={(option) => {
        if (option.value === ADD) dialog.replace(() => <DialogNetworkAllow settings={props.settings} />)
      }}
      actions={[
        {
          command: "stash.delete",
          title: "remove",
          disabled: (option) => !hosts().find((host) => host.entry === option?.value)?.removable,
          onTrigger: (option) => {
            if (!hosts().find((host) => host.entry === option.value)?.removable) return
            if (removing() !== option.value) return void setRemoving(option.value)
            setRemoving(undefined)
            const result = props.settings.removeHost(option.value)
            toast.show({ message: result.message, variant: result.ok ? "success" : "error", duration: 5000 })
            setVersion((value) => value + 1)
          },
        },
      ]}
    />
  )
}

function DialogNetworkAllow(props: { settings: TuiSettings }) {
  const dialog = useDialog()
  const toast = useToast()
  const back = () => dialog.replace(() => <DialogNetwork settings={props.settings} />)

  return (
    <DialogPrompt
      title="Allow a host"
      placeholder="git.corp.local, *.corp.local, 10.50.0.0/16, wiki.corp.local:8443"
      onConfirm={(value) => {
        const entry = value.trim()
        if (!entry) return
        const result = props.settings.allowHost(entry)
        toast.show({ message: result.message, variant: result.ok ? "success" : "error", duration: 5000 })
        if (result.ok) back()
      }}
      onCancel={back}
    />
  )
}
