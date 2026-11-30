#!/bin/bash
# Release nach k3s (Vorlage: landingpage/deploy/release.sh): baut das Image aus einem sauberen
# `git archive main` auf der Build-VM, legt es in zot, setzt es per Digest und prüft den Rollout.
#
#   bash deploy/release.sh <tag>            z. B. 20261130
#   TROCKEN=1 bash deploy/release.sh <tag>  baut nur, ändert nichts im Cluster
#
# Rückweg (das Deployment behält 3 Revisionen):
#   ssh root@10.11.5.43 'KUBECONFIG=/etc/rancher/k3s/k3s.yaml kubectl -n statsunihockey rollout undo deploy/web'
set -euo pipefail

TAG=${1:?Aufruf: bash deploy/release.sh <tag>}
[[ $TAG =~ ^[a-z0-9][a-z0-9._-]*$ ]] || { echo "Tag ungültig: $TAG"; exit 1; }
SITE=${SITE:-https://statsunihockey.jonasleuenberger.com}
NS=statsunihockey
APP=statsunihockey
PORT=6003
REPO=$(cd "$(dirname "$0")/.." && pwd)
BUILD=${BUILD:-ubuntu@10.11.5.148}

NODE=${NODE:-}
if [ -z "$NODE" ]; then
  for ip in 10.11.5.43 10.11.5.45 10.11.5.41; do
    ssh -o BatchMode=yes -o ConnectTimeout=5 root@$ip true 2>/dev/null && { NODE=$ip; break; }
  done
fi
[ -n "$NODE" ] || { echo "Keine k3s-Node per SSH erreichbar."; exit 1; }
k() { ssh root@$NODE "KUBECONFIG=/etc/rancher/k3s/k3s.yaml kubectl $(printf '%q ' "$@")"; }
ZOT=localhost:30500

ssh root@$NODE "curl -sf -o /dev/null -I http://$ZOT/v2/$APP/manifests/$TAG" && { echo "Tag $TAG gibt es in zot schon."; exit 3; }
COMMIT=$(git -C "$REPO" rev-parse --short main)
DIR=/tmp/$APP-$TAG
echo "Baue $APP:$TAG aus main $COMMIT auf $BUILD"
git -C "$REPO" archive main | ssh $BUILD "rm -rf $DIR && mkdir -p $DIR && tar -x -C $DIR && cd $DIR \
  && sudo docker build -q -t $NODE:30500/$APP:$TAG . >/dev/null"
[ -z "${TROCKEN:-}" ] || { ssh $BUILD "rm -rf $DIR && sudo docker image rm $NODE:30500/$APP:$TAG >/dev/null"; echo "TROCKEN: gebaut, Cluster unverändert."; exit 0; }

ssh $BUILD "sudo docker push -q $NODE:30500/$APP:$TAG >/dev/null && sudo docker image rm $NODE:30500/$APP:$TAG >/dev/null && rm -rf $DIR"
d=$(ssh root@$NODE "curl -sI -H 'Accept: application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json, application/vnd.docker.distribution.manifest.list.v2+json' http://$ZOT/v2/$APP/manifests/$TAG" | tr -d '\r' | awk 'tolower($1)=="docker-content-digest:" {print $2}')
[[ $d == sha256:* ]] || { echo "Digest aus zot nicht lesbar."; exit 1; }
IMG=$ZOT/$APP@$d
echo "In zot: $IMG"

k -n $NS set image ds/image-cache web=$IMG
k -n $NS rollout status ds/image-cache --timeout=600s
k -n $NS set image deploy/web web=$IMG
if ! k -n $NS rollout status deploy/web --timeout=300s; then
  echo "Rollout gescheitert, nehme zurück."
  k -n $NS rollout undo deploy/web
  exit 1
fi

FAIL=0
IP=$(k -n $NS get svc web -o 'jsonpath={.spec.clusterIP}')
chk() { # $1 Name, $2 erwarteter Code, $3 URL, $4 ssh-Host (leer = von hier)
  local got i
  for i in $(seq 12); do
    if [ -n "${4:-}" ]; then got=$(ssh root@$4 "curl -s -o /dev/null -m 20 -w '%{http_code}' $3" || true)
    else got=$(curl -s -o /dev/null -m 20 -w '%{http_code}' "$3" || true); fi
    [ "$got" = "$2" ] && break; sleep 5
  done
  if [ "$got" = "$2" ]; then echo "  ok   $1 $got"; else echo "  FAIL $1: erwartet $2, ist $got"; FAIL=1; fi
}
chk "Service /api/health" 200 "http://$IP:$PORT/api/health" $NODE
chk "Service /" 200 "http://$IP:$PORT/" $NODE
chk "Öffentlich /" 200 "$SITE/"

sed -i -E "s#image: localhost:30500/$APP(:[a-z0-9._-]+|@sha256:[0-9a-f]+)#image: $IMG#" "$REPO/deploy/k3s/$APP.yaml"
echo "deploy/k3s/$APP.yaml auf den neuen Digest gesetzt (noch committen)."
[ $FAIL = 0 ] || { echo "Prüfung fehlgeschlagen. Zurück: kubectl -n $NS rollout undo deploy/web"; exit 1; }
echo "Fertig: $TAG ($COMMIT)"
