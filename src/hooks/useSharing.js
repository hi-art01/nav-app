import { useEffect, useState } from 'react'
import {
  SHARE_LINK_LIMIT, buildShareLink, clearShareHash, countNavigation, describeCounts, downloadBackup, hasShareHash,
  keepStorage, mergeNavigation, plural, preloadZipSupport, readBackup, readShareHash, readStored, writeStored,
} from '../lib/data.js'
import { useActions } from './useActions.js'

const isEmpty = (counts) => !counts.markers && !counts.destinations && !counts.trips && !counts.routes

/**
 * Sending points, and backups. A link holds the points themselves and opens the
 * hosted Helm, which offers to add them. Phones hand it to the share sheet
 * (Messages, WhatsApp, mail). Computers copy it instead: a desktop share sheet
 * often has nowhere useful to send it, and pasting it always works.
 */
export function useSharing({ data, touch, notify, onLoaded }) {
  const { markers, destinations, trips, markerRoutes } = data
  const [sharing, setSharing] = useState(false)
  const [shareLink, setShareLink] = useState(null) // { url, summary, notes } while the copy dialog is open
  const [pendingImport, setPendingImport] = useState(null) // { source, data, counts }
  const [lastBackupAt, setLastBackupAt] = useState(() => {
    const time = readStored('lastBackupAt', null)
    return Number.isFinite(time) ? time : null
  })

  const openShareSheet = ({ url, summary }) => navigator.share({ title: 'Helm', text: `Open this to add ${summary} to your Helm chart.`, url })

  async function sendPoints(points) {
    if (isEmpty(countNavigation(points))) {
      notify('Add a marker or destination first. There’s nothing to send yet.')
      return
    }
    setSharing(true)
    try {
      const built = await buildShareLink(points)
      const link = {
        url: built.url,
        summary: describeCounts(countNavigation(built.data)),
        notes: [
          built.leftOutTrips ? `${plural(built.leftOutTrips, 'older trip')} left out to keep the link short.` : null,
          built.url.length > SHARE_LINK_LIMIT ? 'It’s a long link. If it won’t open, send a backup file instead.' : null,
        ].filter(Boolean).join(' '),
      }
      if (navigator.share && touch) {
        try {
          await openShareSheet(link)
          notify(`Shared ${link.summary}. ${link.notes}`.trim())
          return
        } catch (error) {
          if (error?.name === 'AbortError') return
        }
      }
      try {
        await navigator.clipboard.writeText(link.url)
        notify(`Link copied with ${link.summary}. Paste it into a text or email. ${link.notes}`.trim(), { duration: link.notes ? 10000 : 6000 })
      } catch {
        // No clipboard access (some browsers after a pause, older webviews): show the link to copy by hand.
        setShareLink(link)
      }
    } catch (error) {
      notify(error?.message || 'The link couldn’t be made. Try again.', { tone: 'error' })
    } finally {
      setSharing(false)
    }
  }

  async function copyShareUrl() {
    try {
      await navigator.clipboard.writeText(shareLink.url)
      setShareLink(null)
      notify('Link copied. Paste it into a text or email.')
    } catch {
      document.querySelector('.share-text')?.select()
      notify('Copying is blocked here. The link is selected, so copy it with your keyboard or a long press.', { tone: 'error' })
    }
  }

  async function shareFromDialog() {
    try {
      await openShareSheet(shareLink)
      setShareLink(null)
    } catch (error) {
      if (error?.name !== 'AbortError') notify('Sharing isn’t available here. Copy the link instead.', { tone: 'error' })
    }
  }

  async function exportBackup() {
    if (data.isEmpty) {
      notify('Nothing to back up yet.')
      return
    }
    try {
      await downloadBackup({ markers, destinations, trips, markerRoutes })
      const time = Date.now()
      setLastBackupAt(time)
      writeStored('lastBackupAt', time)
      notify('Backup saved to your downloads.')
    } catch {
      notify('The backup couldn’t be created. Try again.', { tone: 'error' })
    }
  }

  async function importBackupFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      actions.offerImport('file', await readBackup(file))
    } catch (error) {
      notify(error.message || 'That backup couldn’t be read.', { tone: 'error' })
    }
  }

  function offerImport(source, incoming) {
    const request = { source, data: incoming, counts: countNavigation(incoming) }
    if (isEmpty(request.counts)) notify(source === 'link' ? 'That share link is empty.' : 'That backup is empty.')
    else if (data.isEmpty) applyImport(request, 'replace')
    else setPendingImport(request)
  }

  function applyImport(request, mode) {
    const replace = mode === 'replace'
    if (data.recording && replace) {
      notify('End your trip before replacing your data.')
      return
    }
    const next = replace ? request.data : mergeNavigation(data, request.data)
    data.setMarkers(next.markers)
    data.setDestinations(next.destinations)
    data.setTrips(next.trips)
    data.setMarkerRoutes(next.markerRoutes)
    if (replace) data.setActiveDestinationId(null)
    setPendingImport(null)
    keepStorage()
    const added = replace ? request.counts : {
      markers: next.markers.length - markers.length,
      destinations: next.destinations.length - destinations.length,
      trips: next.trips.length - trips.length,
      routes: next.markerRoutes.length - markerRoutes.length,
    }
    notify(isEmpty(added) ? 'Everything in it was already on this device.' : `${replace ? 'Loaded' : 'Added'} ${describeCounts(added)}`)
    onLoaded([...request.data.markers, ...request.data.destinations].map((item) => item.coords), replace)
  }

  const actions = useActions({ offerImport })

  // Shared links: ask before touching saved data, then clear the hash so a
  // reload doesn't import the same link again.
  useEffect(() => {
    let cancelled = false
    const load = async () => {
      if (!hasShareHash()) return
      try {
        const incoming = await readShareHash()
        if (cancelled) return
        clearShareHash()
        if (incoming) actions.offerImport('link', incoming)
        else notify('This link is incomplete. It may have been cut off when it was sent, so ask for it again.', { tone: 'error' })
      } catch (error) {
        // Couldn't load the unzip code (offline). Keep the link so a reload can retry.
        if (!cancelled) notify(error.message, { tone: 'error' })
      }
    }
    load()
    // Warm up the ZIP code once the chart is showing, so backups work offline later.
    const warmUp = setTimeout(preloadZipSupport, 2500)
    window.addEventListener('hashchange', load)
    return () => {
      cancelled = true
      clearTimeout(warmUp)
      window.removeEventListener('hashchange', load)
    }
  }, [actions, notify])

  return {
    sharing, shareLink, pendingImport, lastBackupAt,
    sendPoints, copyShareUrl, shareFromDialog, exportBackup, importBackupFile, applyImport,
    closeShareLink: () => setShareLink(null),
    cancelImport: () => setPendingImport(null),
  }
}
