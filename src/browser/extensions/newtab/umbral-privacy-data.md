# Umbral homepage privacy data

The tracker card reads the Firefox `TrackingDBService` aggregate for
`TRACKERS_ID`. The homepage omits an ads count because tracking cookies are not ads, and
uBlock Origin’s blocked request total includes non-ad requests and does not
establish the required private-browsing exclusion. The service still reads
`TRACKING_COOKIES_ID` for its existing consumers. Each stored unit is a classified
third-party-origin entry from a content-blocking log, not an ad, network
request, or unique domain. The database stores only category, count, and UTC
date. The homepage receives the tracker total and a boolean indicating the
profile scope. It receives no cookie count.

By default, the count includes the available recorded history of profiles registered with
the current application's toolkit profile service, plus the active profile even
if it is unregistered. With `browser.newtabpage.umbral.allProfiles` off,
the service returns the active profile's aggregate before enumerating other
profiles. Users can change this in Settings → Umbral. The registry is the scope used to identify profiles; it
may include profiles shared with another installation or omit unregistered
profiles. Each distinct registered directory is read once, using only the ETP
database in read-only mode. ETP databases use non-exclusive SQLite locking so
that other running profiles can read committed records safely. Missing databases contribute no records. A failed
read or an outdated profile registry makes the counts unavailable instead of
showing a partial total. Clearing tracking protection data removes the affected
records from subsequent totals. Deleted or unavailable historical records
cannot be recovered.
The `browser.contentblocking.database.enabled` preference must be enabled and
the query must succeed to display counts. An empty successful query is a valid
zero. A disabled source or query error is shown as “No data”.

`WindowGlobalParent.MaybeReportContentBlockingLog` returns before recording
logs from private browsing contexts. The current process flushes its live content-blocking logs before querying.
Other processes are not asked to flush, so their pending events may appear later.
Totals are snapshots of the persisted data, not an atomic cross-profile snapshot. The homepage actor accepts requests only from
`about:home` and `about:newtab`, validates the response schema, and sends no
URLs, domains, history, or tab identifiers to the document.

uBlock Origin remains the original signed XPI. Its separate AddonManager
indicator reports whether the extension is enabled. Verify actual blocking
with `scripts/tests/umbral_blocking.py`, which uses two identical images
and checks both server requests and decoded image sizes.

Hidden Home tabs defer their first read until visible. The actor refreshes on
return, drops replies for closed or replaced documents, and shares concurrent
database reads only within the same profile scope. Completed queries are
discarded, including failures, so later visits can see new records. There is
no polling for statistics.
