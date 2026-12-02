const assets = __ASSETS__;
const categories = ['dns','cloud','ai','dev','resources'];
const json = (value, status = 200) => Response.json(value, {status, headers: {'Cache-Control': 'no-store', 'X-Content-Type-Options':'nosniff'}});
const error = (message, status=400) => json({error:message}, status);
function identity(request) {
  const id=request.headers.get('oai-authenticated-user-id');
  const email=request.headers.get('oai-authenticated-user-email');
  let name=request.headers.get('oai-authenticated-user-full-name') || email || '';
  if (request.headers.get('oai-authenticated-user-full-name-encoding') === 'percent-encoded-utf-8') { try { name=decodeURIComponent(name); } catch {} }
  return {id,email,name:name.slice(0,80),admin:Boolean(id && email && email.trim().toLowerCase()==='boomdigital1999@proton.me')};
}
export default {
 async fetch(request, env) {
  const url=new URL(request.url), user=identity(request);
  if (url.pathname==='/api/me') return json(user.id && user.email ? {email:user.email,name:user.name,admin:user.admin} : {email:null,admin:false});
  if (url.pathname.startsWith('/api/')) {
   if (!env.DB) return error('Cơ sở dữ liệu chưa sẵn sàng.',503);
   if (request.method !== 'GET') {
    if (!user.id || !user.email) return error('Vui lòng đăng nhập.',401);
    if (request.headers.get('origin') !== url.origin) return error('Yêu cầu không hợp lệ.',403);
    if (!request.headers.get('content-type')?.includes('application/json') && request.method !== 'DELETE') return error('Yêu cầu không hợp lệ.',415);
   }
   try {
    const db=env.DB;
    if (url.pathname==='/api/categories' && request.method==='GET') {
     const {results}=await db.prepare('SELECT id,name,description FROM forum_categories ORDER BY created_at ASC').all();return json({categories:results});
    }
    if (url.pathname==='/api/categories' && request.method==='POST') {
     if(!user.admin)return error('Chỉ quản trị viên mới được tạo chuyên mục.',403);
     const data=await request.json();const name=typeof data.name==='string'?data.name.trim():'';const description=typeof data.description==='string'?data.description.trim():'';
     if(!name||name.length>80||description.length>200)return error('Tên phải có 1–80 ký tự và mô tả tối đa 200 ký tự.');
     if (['tên miền & dns','cloud & vps','trí tuệ nhân tạo','dev & open source','tài nguyên'].includes(name.toLocaleLowerCase('vi'))) return error('Tên chuyên mục đã tồn tại.',409);
     const exists=await db.prepare('SELECT id FROM forum_categories WHERE lower(name)=lower(?)').bind(name).first();
     if(exists)return error('Tên chuyên mục đã tồn tại.',409);
     const id=crypto.randomUUID();await db.prepare('INSERT INTO forum_categories VALUES (?,?,?,?)').bind(id,name,description,Date.now()).run();return json({id,name,description},201);
    }
    if (url.pathname==='/api/chat' && request.method==='GET') {
     const {results}=await db.prepare('SELECT id,author_id,author_name,content,created_at FROM (SELECT id,author_id,author_name,content,created_at FROM chat_messages ORDER BY created_at DESC LIMIT 100) ORDER BY created_at ASC').all();
     return json({messages:results.map(m=>({...m,author_id:undefined,can_delete:!!user.id&&(m.author_id===user.id||user.admin)}))});
    }
    if (url.pathname==='/api/chat' && request.method==='POST') {
     const data=await request.json(),content=typeof data.content==='string'?data.content.trim():'';
     if(!content||content.length>500)return error('Tin nhắn phải có từ 1 đến 500 ký tự.');
     await db.prepare('INSERT INTO chat_messages VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),user.id,user.admin?'Boom Digital':user.name,content,Date.now()).run();return json({ok:true},201);
    }
    const chat=url.pathname.match(/^\/api\/chat\/([0-9a-f-]+)$/);
    if(chat&&request.method==='DELETE') {const m=await db.prepare('SELECT author_id FROM chat_messages WHERE id=?').bind(chat[1]).first();if(!m)return error('Không tìm thấy tin nhắn.',404);if(user.id!==m.author_id&&!user.admin)return error('Bạn không có quyền xóa tin nhắn.',403);await db.prepare('DELETE FROM chat_messages WHERE id=?').bind(chat[1]).run();return json({ok:true});}
    if (url.pathname==='/api/posts' && request.method==='GET') {
     const category=url.searchParams.get('category');
     const query='SELECT p.id,p.author_id,p.author_name,p.content,p.category,p.created_at,(SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id) AS comment_count,(SELECT COUNT(*) FROM reactions r WHERE r.post_id=p.id) AS reaction_count,(SELECT kind FROM reactions r WHERE r.post_id=p.id AND r.user_id=?) AS my_reaction FROM posts p ';
     const order='ORDER BY p.created_at DESC LIMIT 100';
     const statement=category
       ? db.prepare(query+'WHERE p.category=? '+order).bind(user.id || '',category)
       : db.prepare(query+order).bind(user.id || '');
     const {results}=await statement.all();
     return json({posts:results.map(p=>({...p,author_id:undefined,can_delete:!!user.id&&(p.author_id===user.id||user.admin)}))});
    }
    if (url.pathname==='/api/posts' && request.method==='POST') {
     const data=await request.json(); const content=typeof data.content==='string'?data.content.trim():'';
     if (!content || content.length>3000 || typeof data.category!=='string') return error('Hãy nhập nội dung tối đa 3.000 ký tự và chọn chuyên mục.');
     if (!categories.includes(data.category) && !await db.prepare('SELECT id FROM forum_categories WHERE id=?').bind(data.category).first()) return error('Chuyên mục không tồn tại.');
     const id=crypto.randomUUID();await db.prepare('INSERT INTO posts VALUES (?,?,?,?,?,?)').bind(id,user.id,user.admin?'Boom Digital':user.name,content,data.category,Date.now()).run();return json({id},201);
    }
    const match=url.pathname.match(/^\/api\/posts\/([0-9a-f-]+)(?:\/(comments|reaction))?$/);
    if (match) {
     const [,id,action]=match;const post=await db.prepare('SELECT author_id FROM posts WHERE id=?').bind(id).first();if(!post)return error('Không tìm thấy bài viết.',404);
     if (!action && request.method==='DELETE') {
      if(user.id!==post.author_id&&!user.admin)return error('Bạn không có quyền xóa bài viết.',403);
      await db.batch([db.prepare('DELETE FROM reactions WHERE post_id=?').bind(id),db.prepare('DELETE FROM comments WHERE post_id=?').bind(id),db.prepare('DELETE FROM posts WHERE id=?').bind(id)]);return json({ok:true});
     }
     if (action==='comments' && request.method==='GET') {
      const {results}=await db.prepare('SELECT id,author_id,author_name,content,created_at FROM comments WHERE post_id=? ORDER BY created_at ASC LIMIT 200').bind(id).all();return json({comments:results.map(c=>({...c,author_id:undefined,can_delete:!!user.id&&(c.author_id===user.id||user.admin)}))});
     }
     if (action==='comments' && request.method==='POST') {
      const data=await request.json(), content=typeof data.content==='string'?data.content.trim():'';if(!content||content.length>1000)return error('Bình luận phải có từ 1 đến 1.000 ký tự.');
      await db.prepare('INSERT INTO comments VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),id,user.id,user.admin?'Boom Digital':user.name,content,Date.now()).run();return json({ok:true},201);
     }
     if(action==='reaction'&&request.method==='POST') {
      const data=await request.json();if(!['like','love','celebrate',null].includes(data.kind))return error('Cảm xúc không hợp lệ.');
      if(data.kind===null)await db.prepare('DELETE FROM reactions WHERE post_id=? AND user_id=?').bind(id,user.id).run();
      else await db.prepare('INSERT INTO reactions (post_id,user_id,kind) VALUES (?,?,?) ON CONFLICT(post_id,user_id) DO UPDATE SET kind=excluded.kind').bind(id,user.id,data.kind).run();return json({ok:true});
     }
    }
    const comment=url.pathname.match(/^\/api\/comments\/([0-9a-f-]+)$/);
    if(comment&&request.method==='DELETE') {const c=await db.prepare('SELECT author_id FROM comments WHERE id=?').bind(comment[1]).first();if(!c)return error('Không tìm thấy bình luận.',404);if(user.id!==c.author_id&&!user.admin)return error('Bạn không có quyền xóa bình luận.',403);await db.prepare('DELETE FROM comments WHERE id=?').bind(comment[1]).run();return json({ok:true});}
    return error('Không tìm thấy chức năng.',404);
   } catch(e) { console.error('API error',e); return error('Không thể xử lý yêu cầu. Vui lòng thử lại.',500); }
  }
  const asset=assets[url.pathname==='/'?'/index.html':url.pathname];if(!asset)return new Response('Not found',{status:404});return new Response(asset.body,{headers:{'Content-Type':asset.type,'X-Content-Type-Options':'nosniff'}});
 }
};
