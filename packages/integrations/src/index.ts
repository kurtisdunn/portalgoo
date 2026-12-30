/**
 * Portalgoo's built-in integrations (SPEC.md "v1 integrations"). Each lives in its own folder with fixtures and tests.
 * The web app and worker register `builtinIntegrations` (plus enabled plugins' integrations) in one registry.
 */
import type { AnyIntegration } from '@portalgoo/core/integration'
import adguard from '../adguard/index'
import cockpit from '../cockpit/index'
import docker from '../docker/index'
import gitea from '../gitea/index'
import homeassistant from '../homeassistant/index'
import httpJson from '../http-json/index'
import jellyfin from '../jellyfin/index'
import mysql from '../mysql/index'
import nzbget from '../nzbget/index'
import pihole from '../pihole/index'
import plex from '../plex/index'
import postgres from '../postgres/index'
import prowlarr from '../prowlarr/index'
import proxmox from '../proxmox/index'
import qbittorrent from '../qbittorrent/index'
import radarr from '../radarr/index'
import sonarr from '../sonarr/index'
import truenas from '../truenas/index'
import unifi from '../unifi/index'
import uptimekuma from '../uptimekuma/index'

export const builtinIntegrations: readonly AnyIntegration[] = [
  httpJson,
  sonarr,
  radarr,
  prowlarr,
  qbittorrent,
  nzbget,
  plex,
  jellyfin,
  homeassistant,
  unifi,
  pihole,
  adguard,
  gitea,
  cockpit,
  proxmox,
  truenas,
  uptimekuma,
  postgres,
  mysql,
  docker,
]

export {
  adguard,
  cockpit,
  docker,
  gitea,
  homeassistant,
  httpJson,
  jellyfin,
  mysql,
  nzbget,
  pihole,
  plex,
  postgres,
  prowlarr,
  proxmox,
  qbittorrent,
  radarr,
  sonarr,
  truenas,
  unifi,
  uptimekuma,
}
export { fieldDefsFor } from '@portalgoo/core/integration'
