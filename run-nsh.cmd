@echo off
setlocal
title NSH development
set "PATH=%~dp0.tools\node-v24.22.3-win-x64;%~dp0.tools\dotnet;%PATH%"
rem Optional: point NSH at another Prisma checkout. Uncomment and edit the path.
rem set "PRISMA_HOME=D:\path\to\Prisma\prisma"
if not defined PRISMA_HOME if exist "%~dp0..\Prisma\prisma\api\server.py" set "PRISMA_HOME=%~dp0..\Prisma\prisma"
if not defined PRISMA_HOME if exist "%~dp0Prisma\prisma\api\server.py" set "PRISMA_HOME=%~dp0Prisma\prisma"
rem Prisma workspace data always goes to <workspace>\.prisma.
rem The software library is shared by every workspace; uncomment to move it.
rem set "PRISMA_SHARED_ROOT=D:\NSHPrismaShared"
rem Legacy fallback only (no Agent workspace): shared Prisma data root.
rem set "PRISMA_DATA_ROOT=D:\PrismaData"
cd /d "%~dp0"
corepack yarn fast:dev:nsh
