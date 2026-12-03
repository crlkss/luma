import assert from "node:assert/strict";
import {test} from "node:test";
import {libraryEpisodeKey,librarySources} from "../lib/open-media";

test("the HTTPS library accepts explicit absolute episode aliases only within the same series",()=>{
  const aliases=new Map([
    ["tv:42:2:3","tv:42:absolute:29"],
    ["tv:42:0:3","tv:42:absolute:3"],
    ["tv:42:2:4","tv:72:absolute:30"],
  ]);
  assert.equal(libraryEpisodeKey("tv:42:2:3",aliases),"tv:42:absolute:29");
  assert.equal(libraryEpisodeKey("tv:42:0:3",aliases),undefined);
  assert.equal(libraryEpisodeKey("tv:42:2:4",aliases),undefined);
  assert.equal(libraryEpisodeKey("tv:42:3:3",aliases),undefined);
  assert.deepEqual(librarySources("tv:45745:1:1",7),[]);
  assert.ok(librarySources("movie:45745",7).every(source=>source.priority===7));
});
