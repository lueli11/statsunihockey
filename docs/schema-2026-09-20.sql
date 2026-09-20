-- Schemaaenderungen vom 20.09.2026 (Erweiterungen A-E).
-- Erzeugt mit: prisma migrate diff --from-schema-datamodel <stand a13927c> --to-schema-datamodel prisma/schema.prisma --script
--
-- Rein additiv: neue Tabellen, nullable Spalten, Indizes, ein Fremdschluessel.
-- Kein DROP, keine Typaenderung - kein Datenverlust moeglich.
--
-- Entweder diese Datei einspielen ODER 'npx prisma db push' mit gesetzter
-- DATABASE_URL. Beides fuehrt zum selben Stand; db push ist der uebliche Weg.
-- Wichtig: als Rolle 'unihockey' ausfuehren, damit die Objekte ihr gehoeren.

-- AlterTable
ALTER TABLE "Player" ADD COLUMN     "leagueId" INTEGER,
ADD COLUMN     "penaltyMin" INTEGER;

-- CreateTable
CREATE TABLE "League" (
    "id" SERIAL NOT NULL,
    "season" TEXT NOT NULL,
    "league" INTEGER NOT NULL,
    "gameClass" INTEGER NOT NULL,
    "label" TEXT NOT NULL,

    CONSTRAINT "League_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Game" (
    "id" SERIAL NOT NULL,
    "season" TEXT NOT NULL,
    "playedAt" TIMESTAMP(3) NOT NULL,
    "homeTeamId" TEXT,
    "homeName" TEXT NOT NULL,
    "awayTeamId" TEXT,
    "awayName" TEXT NOT NULL,
    "homeGoals" INTEGER NOT NULL,
    "awayGoals" INTEGER NOT NULL,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Game_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncRun" (
    "id" SERIAL NOT NULL,
    "art" TEXT NOT NULL,
    "season" TEXT NOT NULL,
    "gestartet" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "beendet" TIMESTAMP(3),
    "erfolg" BOOLEAN,
    "fehler" TEXT,
    "anzahl" INTEGER NOT NULL DEFAULT 0,
    "notiz" TEXT,

    CONSTRAINT "SyncRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "League_season_league_gameClass_key" ON "League"("season", "league", "gameClass");

-- CreateIndex
CREATE INDEX "Game_homeTeamId_idx" ON "Game"("homeTeamId");

-- CreateIndex
CREATE INDEX "Game_awayTeamId_idx" ON "Game"("awayTeamId");

-- CreateIndex
CREATE UNIQUE INDEX "Game_season_playedAt_homeName_awayName_key" ON "Game"("season", "playedAt", "homeName", "awayName");

-- CreateIndex
CREATE INDEX "SyncRun_gestartet_idx" ON "SyncRun"("gestartet");

-- CreateIndex
CREATE INDEX "Player_season_points_idx" ON "Player"("season", "points");

-- CreateIndex
CREATE INDEX "Player_teamId_idx" ON "Player"("teamId");

-- CreateIndex
CREATE INDEX "Player_teamName_idx" ON "Player"("teamName");

-- CreateIndex
CREATE INDEX "Player_leagueId_points_idx" ON "Player"("leagueId", "points");

-- AddForeignKey
ALTER TABLE "Player" ADD CONSTRAINT "Player_leagueId_fkey" FOREIGN KEY ("leagueId") REFERENCES "League"("id") ON DELETE SET NULL ON UPDATE CASCADE;

