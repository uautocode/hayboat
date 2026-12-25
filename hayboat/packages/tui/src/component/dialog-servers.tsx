// hayboat: the model servers in the user's config. Opened with /servers, and from the model list.
import { createMemo, createResource, createSignal, onMount } from "solid-js"
import { Keymap } from "../context/keymap"
import type { TuiSettings } from "../context/runtime"
import { useTheme } from "../context/theme"
import { useDialog } from "../ui/dialog"
import { DialogPrompt } from "../ui/dialog-prompt"
import { DialogSelect } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import { errorMessage } from "../util/error"

const ADD = "\u0000add"

export function DialogServers(props: { settings: TuiSettings }) {
  const dialog = useDialog()
  const toast = useToast()
  const theme = useTheme().surface("dialog")
  const shortcuts = Keymap.useShortcuts()
  // Wide enough for an address beside its name and state.
  onMount(() => dialog.setSize("large"))
  const [servers, { refetch }] = createResource(() => props.settings.servers())
  const [removing, setRemoving] = createSignal<string>()

  const options = createMemo(() => [
    {
      value: ADD,
      title: "Add a model server…",
      description: "llama.cpp, Ollama, LM Studio, vLLM or any OpenAI-compatible server",
    },
    ...(servers() ?? []).map((server) => {
      const confirming = removing() === server.id
      return {
        value: server.id,
        title: confirming ? `Press ${shortcuts.get("stash.delete")} again to remove ${server.id}` : server.id,
        bg: confirming ? theme.background.action.destructive.focused : undefined,
        fg: confirming ? theme.text.action.destructive.focused : undefined,
        description: `${server.kind} · ${server.baseURL}`,
        footer: server.status,
        footerColor: server.ok ? theme.text.feedback.success.base : theme.text.feedback.warning.base,
      }
    }),
  ])

  return (
    <DialogSelect
      title="Model servers"
      options={options()}
      onMove={() => setRemoving(undefined)}
      onSelect={(option) => {
        if (option.value === ADD) return void dialog.replace(() => <DialogServerAdd settings={props.settings} />)
        void refetch()
      }}
      actions={[
        {
          command: "stash.delete",
          title: "remove",
          disabled: (option) => option === undefined || option.value === ADD,
          onTrigger: (option) => {
            if (option.value === ADD) return
            if (removing() !== option.value) return void setRemoving(option.value)
            setRemoving(undefined)
            const result = props.settings.removeServer(option.value)
            toast.show({ message: result.message, variant: result.ok ? "success" : "error", duration: 5000 })
            void refetch()
          },
        },
      ]}
    />
  )
}

function DialogServerAdd(props: { settings: TuiSettings }) {
  const dialog = useDialog()
  const toast = useToast()
  const [busy, setBusy] = createSignal(false)
  const back = () => dialog.replace(() => <DialogServers settings={props.settings} />)

  return (
    <DialogPrompt
      title="Add a model server"
      placeholder="http://HOST:PORT"
      busy={busy()}
      busyText="Asking the server what it is…"
      onConfirm={(value) => {
        const address = value.trim()
        if (!address) return
        setBusy(true)
        void props.settings
          .addServer(address)
          .then(
            (result) => {
              toast.show({ message: result.message, variant: result.ok ? "success" : "error", duration: 8000 })
              if (result.ok) back()
            },
            (error) => toast.show({ message: errorMessage(error), variant: "error", duration: 8000 }),
          )
          .finally(() => setBusy(false))
      }}
      onCancel={back}
    />
  )
}
