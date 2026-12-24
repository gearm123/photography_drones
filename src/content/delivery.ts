// Photo delivery terms. Every customer page and photographer message takes them from here.
export const delivery = { photosPerHour: 30, phoneHours: 24, cameraDays: 5 } as const

export const photoQuestion = 'How many photos do I get, and when?'
export const photoAnswer = `At least ${delivery.photosPerHour} photos for each booked hour. Camera photos are edited. Phone photos arrive within ${delivery.phoneHours} hours of the session, camera photos within ${delivery.cameraDays} days. Your photographer sends you the photos on WhatsApp.`

/** When the photos are due. Anything that is not a phone session has the camera deadline. */
export const photosDueAt = (service: string, sessionEndMs: number) => sessionEndMs + (service === 'phone' ? delivery.phoneHours : delivery.cameraDays * 24) * 3_600_000

export const sendPhotos = {
  en: 'Send the photos to the customer on WhatsApp, then tell Tripframe when they\u2019re sent.',
  th: 'ส่งรูปภาพให้ลูกค้าทาง WhatsApp แล้วแจ้ง Tripframe เมื่อส่งแล้ว',
}

/** How many photos a job needs: "60+, edited". */
export function photoCount(service: string, hours: number): { en: string; th: string } {
  const count = hours * delivery.photosPerHour
  const phone = service === 'phone'
  return { en: `${count}+${phone ? '' : ', edited'}`, th: `อย่างน้อย ${count} รูป${phone ? '' : ' (แต่งแล้ว)'}` }
}

/** The one line a photographer gets about a job's photos. */
export function photoBrief(service: string, hours: number): { en: string; th: string } {
  const phone = service === 'phone'
  const count = photoCount(service, hours)
  return {
    en: `Photos: ${count.en}, within ${phone ? `${delivery.phoneHours} hours` : `${delivery.cameraDays} days`}. ${sendPhotos.en}`,
    th: `รูปภาพ: ${count.th} ภายใน ${phone ? `${delivery.phoneHours} ชั่วโมง` : `${delivery.cameraDays} วัน`} ${sendPhotos.th}`,
  }
}
