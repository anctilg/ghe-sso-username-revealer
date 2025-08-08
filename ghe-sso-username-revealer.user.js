// ==UserScript==
// @name         GHE SSO Real Name Revealer
// @namespace    https://anctil.dev/
// @version      2025-08-08
// @description  Reveal the real names behind the SSO username on GitHub Enterprise without having to hover on the links.
// @author       Guilaume Anctil
// @match        https://*.ghe.com/*
// @grant        none
// ==/UserScript==

// Released under the Apache License 2.0, see LICENSE file in the root of the repository for details.
// Copyright (c) 2025 Guilaume Anctil

// This script might not work on all GHE instances, as it relies on the username format being easily identifiable,
// but since it does not change link URLs, it should not break catastrophically if it does not work.

(function () {
  "use strict";

  /** Update this pattern to match your SSO's username format */
  const USER_NAME_PATTERN = /u[0-9]{6}/;

  /**
   *  Links that need to be processed, format is { name: string, action: (newName: string) => void }
   *  where name is the matched username, and action is a function that replaces the link text with the provided profile name.
   **/
  let linksToProcess = [];
  /** Interval for limiting the network requests to GHE */
  let fetchIntervalId = -1;
  /** Links in here are being downloaded, duplicate requests can be put at the end of the queue */
  let linksBeingFetched = {};
  /**
   * We put a delay before looking for links, waiting for the page to finish changing its dom. We also listen
   * to our own changes to the DOM, so we only want to handle a single update otherwise we can freeze the browser.
   */
  let observeDomTimeout = -1;

  /**
   * Processes a single link by fetching its name from the server or localStorage, then calling the action to replace the link text.
   * Usually only called when fetching is required.
   */
  const processLink = async (link) => {
    if (link.name && link.action) {
      // In local storage, call action immediately
      if (localStorage.getItem(link.name)) {
        link.action(localStorage.getItem(link.name));
        return;
      }

      // Already being fetched, push back at the end of the queue until it gets into localStorage
      if (linksBeingFetched[link.name]) {
        addLink(link);
        return;
      }

      // Fet the user profile page from GHE
      linksBeingFetched[link.name] = true;
      const response = await fetch(
        `https://${window.location.host}/${link.name}`,
        {
          method: "GET",
          credentials: "include",
        }
      );

      // Read the <title> tag to get the name
      // Example title: "username (Real Name)"
      // We store the name in localStorage as Real Name (username)
      if (response.ok) {
        const text = await response.text();
        const matches = text.match(/<title>(.*?) \((.*?)\)<\/title>/);
        const nameReplacement = `${matches[2]} (${matches[1]})`;
        localStorage.setItem(link.name, nameReplacement);
        link.action(nameReplacement);
      }
      delete linksBeingFetched[link.name];
    }
  };

  /** Adds a link to the processing queue, or processes it immediately if the name is already known */
  const addLink = async (link) => {
    const name = localStorage.getItem(link.name);
    if (name) {
      link.action(name);
      return;
    }

    linksToProcess.push(link);

    // Restart the queue if it was not already running
    if (fetchIntervalId === -1) {
      fetchIntervalId = setInterval(() => {
        if (linksToProcess.length > 0) {
          const link = linksToProcess.shift();
          processLink(link);
        } else {
          clearInterval(fetchIntervalId);
          fetchIntervalId = -1;
        }
      }, 500);
    }
  };

  /**
   * Looks for <a> elements that contains a username pattern in their text content.
   * Links with things that look like issue numbers are ignored. And links with "from" in them
   * are also ignored, as this could be a reference to a branch name containing the username.
   */
  const updateUsernames = () => {
    const handledLinkAttributeName = "data-ghe-urevealer";
    const linkNodes = document.body.querySelectorAll(
      `a:not([${handledLinkAttributeName}])`
    );

    // Limit links visited at a time to avoid performance issues
    const MAX_LINKS_VISITED_PER_RUN = 200;
    for (
      let i = 0;
      i < linkNodes.length && i < MAX_LINKS_VISITED_PER_RUN;
      ++i
    ) {
      // Relaunch the search as we were not done
      if (i === MAX_LINKS_VISITED_PER_RUN - 1) {
        resetLookupTimer();
        return;
      }

      const anchor = linkNodes[i];

      // We mark links that have been processed to avoid processing them again
      if (anchor.getAttribute(handledLinkAttributeName)) {
        return;
      }
      anchor.setAttribute(handledLinkAttributeName, "true");

      const matches =
        !anchor.textContent.includes("from") &&
        !anchor.textContent.match("#[0-9]+") &&
        anchor.textContent.match(USER_NAME_PATTERN);
      if (matches) {
        addLink({
          name: matches[0],
          action: (name) => {
            if (anchor.textContent.includes(name.split(" ")[0])) {
              return; // Already contains the name, skip, this is useless
            }

            const newName = anchor.textContent.replace(matches[0], name);
            anchor.textContent = newName;
          },
        });
      }
    }
  };

  // Reset the delay until the dom changes slow down so we execute only once after the storm is over
  const resetLookupTimer = () => {
    if (observeDomTimeout !== -1) {
      clearTimeout(observeDomTimeout);
      observeDomTimeout = -1;
    }
    observeDomTimeout = setTimeout(() => {
      updateUsernames();
    }, 50);
  };

  // Observe the body for changes, and update user numbers when the DOM changes
  let MutationObserver =
    window.MutationObserver || window.WebKitMutationObserver;

  if (MutationObserver) {
    // define a new observer
    let mutationObserver = new MutationObserver(resetLookupTimer);

    // have the observer observe for changes in children
    mutationObserver.observe(document.body, { childList: true, subtree: true });
    return mutationObserver;
  } else if (window.addEventListener) {
    // browser support fallback
    document.body.addEventListener("DOMNodeInserted", resetLookupTimer, false);
  }

  // Initial call to process existing links
  updateUsernames();
})();
