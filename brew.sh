#!/usr/bin/env bash

############################################
# Homebrew                                 #
############################################

echo "Updating to the latest homebrew"

if [[ $(command -v brew) == "" ]]; then
    # NONINTERACTIVE skips the installer's "Press RETURN to continue" prompt (default yes).
    # It uses `sudo -n`, so cache sudo credentials up front.
    sudo -v
    NONINTERACTIVE=1 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
    eval "$(/opt/homebrew/bin/brew shellenv)"
else
    echo "brew is installed. Skipping!"
fi

# Make sure we’re using the latest Homebrew.
brew update

# Upgrade any already-installed formulae.
brew upgrade

# Save Homebrew’s installed location.
BREW_PREFIX=$(brew --prefix)

# Install GNU core utilities (those that come with macOS are outdated).
# Don’t forget to add `$(brew --prefix coreutils)/libexec/gnubin` to `$PATH`.
brew install coreutils
ln -s "${BREW_PREFIX}/bin/gsha256sum" "${BREW_PREFIX}/bin/sha256sum"

# Install GNU `find`, `locate`, `updatedb`, and `xargs`, `g`-prefixed.
brew install findutils
brew install gnu-sed
# Install a modern version of Bash.
brew install bash
brew install bash-completion2
brew install exiftool

# Install `wget`
brew install wget

# Install GnuPG to enable PGP-signing commits.
brew install gnupg

# install tmux for nice ssh affordances
brew install tmux

# Install more recent versions of some macOS tools.
brew install vim
echo 'If you would like to map vi so it opens the brew-installed vim: ln -s /usr/local/bin/vim /usr/local/bin/vi'
brew install grep
brew install openssh
brew install screen
brew install php
brew install gmp

# Install font tools.
brew tap bramstein/webfonttools
brew install sfnt2woff
brew install sfnt2woff-zopfli
brew install woff2

# Install some CTF tools; see https://github.com/ctfs/write-ups.
brew install bfg
brew install binutils
brew install binwalk
brew install cifer
brew install dex2jar
brew install dns2tcp
brew install fcrackzip
brew install foremost
brew install hashpump
brew install hydra
brew install john
brew install knock
brew install netpbm
brew install nmap
brew install pngcheck
brew install socat
brew install sqlmap
brew install tcpflow
brew install tcpreplay
brew install tcptrace
brew install ucspi-tcp # `tcpserver` etc.
brew install xpdf
brew install xz

# Install other useful binaries.
brew install ack
brew install git
brew install git-lfs
brew install gs
brew install imagemagick
brew install lua
brew install lynx
brew install p7zip
brew install pigz
brew install pv
brew install rename
brew install rlwrap
brew install ssh-copy-id
brew install tree
brew install vbindiff
brew install zopfli

# Programming tools
brew install awscli
brew install cloudflared
brew install jq
brew install kubernetes-cli
brew install just
brew install pnpm # independent of the nvm-managed node, unlike `npm install -g`
brew install rust
brew install bat # a way better "cat"
brew install gh # github cli
brew install flyctl
brew install has
brew install rg # ripgrep
brew install fd # also used by pi's find tool (otherwise pi downloads its own copy on first start)
brew install colima # container runtime for the docker CLI
brew install docker-compose
brew install ffmpeg
brew install fswatch
brew install rclone
brew install tailscale
brew install telnet
brew install xcodegen
brew install pipx
brew install newman # postman CLI
brew install mysql-client
brew install postgresql@17
brew install pgvector
brew install redis
brew install qemu
brew install aircrack-ng
brew install render
brew install railway
brew install modal
brew install anomalyco/tap/opencode
brew install pulumi/tap/pulumi
brew install kernel/tap/kernel
brew install openclaw/tap/gitcrawl
brew install --cask gcloud-cli
brew install --cask fing-cli
brew install --cask ngrok

# zsh
brew install zsh-autosuggestions
brew install zsh-syntax-highlighting

# menubar utility to hide icons
brew install --cask jordanbaird-ice
brew install --cask 1password/tap/1password-cli

# Fonts
brew install --cask font-fira-code # used by Zed (init/Zed/settings.json)

# Apps
brew install --cask 1password
brew install --cask bettertouchtool
brew install --cask calibre
brew install --cask cursor
brew install --cask db-browser-for-sqlite
brew install --cask docker
brew install --cask dozer
brew install --cask figma
brew install --cask google-chrome
brew install --cask linear
brew install --cask opal-composer
brew install --cask raycast
brew install --cask readdle-spark # Spark Desktop.app (direct download, not the App Store build)
brew install --cask slack
brew install --cask spotify
brew install --cask vlc
brew install --cask whatsapp
brew install --cask zed
brew install --cask zoom

# NOTE: Adobe Creative Cloud, Photoshop, Lightroom, and InDesign must be installed manually.
# Download the Creative Cloud installer from https://creativecloud.adobe.com/apps/download/creative-cloud

# ai tooling
brew install claude-code
brew install --cask codex
brew install gemini-cli
brew install hunk # review-first terminal diff viewer for agent changes

# Mac App Store CLI (used by init/mas.sh)
brew install mas

# Remove outdated versions from the cellar.
brew cleanup

# note to Dustin: don't forget to run various things, e.g. install cloudflared login for ssh
# cloudflared login
