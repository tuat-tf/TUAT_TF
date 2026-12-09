import {beforeEach,expect,it,vi} from "vitest";
import {isValidElement,type ReactNode} from "react";
import {fixtureMeet} from "@/lib/__fixtures__/competition-meet";
import {OB_MEET} from "@/lib/ob-meet";
const mocks=vi.hoisted(()=>({meet:vi.fn(),official:vi.fn(),preview:false,roles:[] as {name:string;can_manage_system:boolean}[]}));
vi.mock("@/lib/supabase/auth",()=>({getCurrentProfile:async()=>({id:"me",display_name:"本人",grade:"B1",roles:mocks.roles}),isMemberPreviewActive:async()=>mocks.preview}));
vi.mock("@/lib/queries",()=>({getCompetitionById:async(id:string)=>({id,name:"大会",starts_on:"2026-10-13",program_source_url:id==="official"?"https://example.com":null}),getCompetitionProgramEntries:mocks.official}));
vi.mock("@/lib/queries/competition-meet",()=>({getCompetitionMeet:mocks.meet}));
vi.mock("@/components/features/CompetitionMeetResults",()=>({CompetitionMeetResults:"results"}));
vi.mock("@/components/features/CompetitionProgramView",()=>({CompetitionProgramView:"official"}));
vi.mock("@/components/layout/SubHeader",()=>({SubHeader:"header"}));
import Page from "./page";
function find(node:ReactNode,type:string):Record<string,unknown>|undefined{if(Array.isArray(node))return node.map(n=>find(n,type)).find(Boolean);if(!isValidElement<Record<string,unknown>>(node))return;if(node.type===type)return node.props;return find(node.props.children as ReactNode,type);}
beforeEach(()=>{vi.clearAllMocks();mocks.preview=false;mocks.roles=[];mocks.meet.mockResolvedValue({...fixtureMeet(),permissions:{manage:false,groups:false,record:true,register:true,configure:false}});mocks.official.mockResolvedValue([]);});
it.each([{}, {section:"duties"}, {edit:"mine",section:"mine"}, {section:"participants"}])("only renders results for a nonstaff user even with a legacy edit link %j",async search=>{const page=await Page({params:Promise.resolve({id:OB_MEET.competitionId}),searchParams:Promise.resolve(search)});expect(find(page,"results")).toMatchObject({date:"2026-10-13"});expect(mocks.official).not.toHaveBeenCalled();});
it("shows staff the same read-only results",async()=>{mocks.meet.mockResolvedValue(fixtureMeet());const page=await Page({params:Promise.resolve({id:OB_MEET.competitionId}),searchParams:Promise.resolve({})});expect(find(page,"results")).toBeDefined();expect(find(page,"results")?.canOperate).toBeUndefined();});
it("uses the same result viewer for a future managed competition",async()=>{expect(find(await Page({params:Promise.resolve({id:"another"}),searchParams:Promise.resolve({})}),"results")).toBeDefined();});
it("keeps official sources and propagates read failures",async()=>{expect(find(await Page({params:Promise.resolve({id:"official"}),searchParams:Promise.resolve({})}),"official")).toBeDefined();mocks.meet.mockRejectedValue(new Error("read failed"));await expect(Page({params:Promise.resolve({id:OB_MEET.competitionId}),searchParams:Promise.resolve({})})).rejects.toThrow("read failed");});
it("reports an unactivated OB snapshot instead of rendering frozen source data",async()=>{mocks.meet.mockResolvedValue(null);await expect(Page({params:Promise.resolve({id:OB_MEET.competitionId}),searchParams:Promise.resolve({edit:"mine",section:"duties"})})).rejects.toThrow("移行状態");expect(mocks.official).not.toHaveBeenCalled();});
