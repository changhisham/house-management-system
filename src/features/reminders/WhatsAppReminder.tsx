import { MessageCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useHousehold } from '@/hooks/useHousehold'
import { whatsappLink } from '@/lib/whatsapp'

const pageLink = () => `${window.location.origin}${window.location.pathname}`

/** Nudge a housemate on WhatsApp, with a link back to the current page. Hidden for yourself. */
export function WhatsAppReminder({ memberId, text }: { memberId: string; text: string }) {
  const { me, member, memberName } = useHousehold()
  if (memberId === me?.id) return null
  const name = memberName(memberId)
  const message = `Hi ${name}, a reminder from HomeBase: ${text}\n${pageLink()}`
  return (
    <Button asChild size="sm" variant="outline">
      <a href={whatsappLink(member(memberId)?.profile?.phone, message)} target="_blank" rel="noreferrer" aria-label={`Remind ${name} on WhatsApp`}>
        <MessageCircle /> Remind
      </a>
    </Button>
  )
}

/** One message for the whole house. WhatsApp can't link to a group, so the sender picks it from their chats. */
export function WhatsAppGroupReminder({ title, lines }: { title: string; lines: string[] }) {
  if (!lines.length) return null
  const message = `${title}\n${lines.map((l) => `• ${l}`).join('\n')}\n${pageLink()}`
  return (
    <Button asChild size="sm" variant="outline">
      <a href={whatsappLink(null, message)} target="_blank" rel="noreferrer" aria-label="Remind the group on WhatsApp">
        <MessageCircle /> Remind group
      </a>
    </Button>
  )
}
