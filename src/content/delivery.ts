// Photo delivery terms. Every customer page and photographer message takes them from here.
export const delivery = { photosPerHour: 30, phoneHours: 24, cameraDays: 5 } as const

export const photoQuestion = 'How many photos do I get, and when?'
export const photoAnswer = `At least ${delivery.photosPerHour} photos for each booked hour. Camera photos are edited. Phone photos arrive within ${delivery.phoneHours} hours of the session, camera photos within ${delivery.cameraDays} days. Your photographer sends you a Google Drive link on WhatsApp.`

/** When the photos are due. Anything that is not a phone session has the camera deadline. */
export const photosDueAt = (service: string, sessionEndMs: number) => sessionEndMs + (service === 'phone' ? delivery.phoneHours : delivery.cameraDays * 24) * 3_600_000

/** The one line a photographer gets about a job's photos. */
export function photoBrief(service: string, hours: number): { en: string; th: string } {
  const phone = service === 'phone'
  const count = hours * delivery.photosPerHour
  return {
    en: `Photos: ${count}+${phone ? '' : ', edited'}, within ${phone ? `${delivery.phoneHours} hours` : `${delivery.cameraDays} days`}, by Google Drive link to the customer on WhatsApp. Send Tripframe the same link before you are paid.`,
    th: `รูปภาพ: อย่างน้อย ${count} รูป${phone ? '' : ' (แต่งแล้ว)'} ภายใน ${phone ? `${delivery.phoneHours} ชั่วโมง` : `${delivery.cameraDays} วัน`} ส่งลิงก์ Google Drive ให้ลูกค้าทาง WhatsApp และส่งลิงก์เดียวกันให้ Tripframe ก่อนรับเงิน`,
  }
}
