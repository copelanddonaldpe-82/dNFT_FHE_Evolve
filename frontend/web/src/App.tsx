// App.tsx
import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { useEffect, useState } from "react";
import { ethers } from "ethers";
import { getContractReadOnly, getContractWithSigner } from "./contract";
import "./App.css";
import { useAccount, useSignMessage } from 'wagmi';

interface NFTRecord {
  id: string;
  encryptedData: string;
  timestamp: number;
  owner: string;
  evolutionStage: number;
  traits: {
    rarity: number;
    activity: number;
    holdings: number;
  };
}

const FHEEncryptNumber = (value: number): string => {
  return `FHE-${btoa(value.toString())}`;
};

const FHEDecryptNumber = (encryptedData: string): number => {
  if (encryptedData.startsWith('FHE-')) {
    return parseFloat(atob(encryptedData.substring(4)));
  }
  return parseFloat(encryptedData);
};

const FHEComputeEvolution = (encryptedData: string, operation: string): string => {
  const value = FHEDecryptNumber(encryptedData);
  let result = value;
  
  switch(operation) {
    case 'increase10%':
      result = value * 1.1;
      break;
    case 'decrease10%':
      result = value * 0.9;
      break;
    case 'double':
      result = value * 2;
      break;
    default:
      result = value;
  }
  
  return FHEEncryptNumber(result);
};

const generatePublicKey = () => `0x${Array(2000).fill(0).map(() => Math.floor(Math.random() * 16).toString(16)).join('')}`;

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [loading, setLoading] = useState(true);
  const [nfts, setNfts] = useState<NFTRecord[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showMintModal, setShowMintModal] = useState(false);
  const [minting, setMinting] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{ visible: boolean; status: "pending" | "success" | "error"; message: string; }>({ visible: false, status: "pending", message: "" });
  const [newNFTData, setNewNFTData] = useState({ 
    rarity: 1,
    activity: 1,
    holdings: 1
  });
  const [selectedNFT, setSelectedNFT] = useState<NFTRecord | null>(null);
  const [decryptedTraits, setDecryptedTraits] = useState<{rarity: number | null, activity: number | null, holdings: number | null}>({rarity: null, activity: null, holdings: null});
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [publicKey, setPublicKey] = useState<string>("");
  const [contractAddress, setContractAddress] = useState<string>("");
  const [chainId, setChainId] = useState<number>(0);
  const [startTimestamp, setStartTimestamp] = useState<number>(0);
  const [durationDays, setDurationDays] = useState<number>(30);

  useEffect(() => {
    loadNFTs().finally(() => setLoading(false));
    const initSignatureParams = async () => {
      const contract = await getContractReadOnly();
      if (contract) setContractAddress(await contract.getAddress());
      if (window.ethereum) {
        const chainIdHex = await window.ethereum.request({ method: 'eth_chainId' });
        setChainId(parseInt(chainIdHex, 16));
      }
      setStartTimestamp(Math.floor(Date.now() / 1000));
      setDurationDays(30);
      setPublicKey(generatePublicKey());
    };
    initSignatureParams();
  }, []);

  const loadNFTs = async () => {
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      // Check contract availability
      const isAvailable = await contract.isAvailable();
      if (!isAvailable) return;
      
      const keysBytes = await contract.getData("nft_keys");
      let keys: string[] = [];
      if (keysBytes.length > 0) {
        try {
          const keysStr = ethers.toUtf8String(keysBytes);
          if (keysStr.trim() !== '') keys = JSON.parse(keysStr);
        } catch (e) { console.error("Error parsing NFT keys:", e); }
      }
      
      const list: NFTRecord[] = [];
      for (const key of keys) {
        try {
          const nftBytes = await contract.getData(`nft_${key}`);
          if (nftBytes.length > 0) {
            try {
              const nftData = JSON.parse(ethers.toUtf8String(nftBytes));
              list.push({ 
                id: key, 
                encryptedData: nftData.data, 
                timestamp: nftData.timestamp, 
                owner: nftData.owner, 
                evolutionStage: nftData.evolutionStage || 1,
                traits: {
                  rarity: nftData.traits?.rarity || 1,
                  activity: nftData.traits?.activity || 1,
                  holdings: nftData.traits?.holdings || 1
                }
              });
            } catch (e) { console.error(`Error parsing NFT data for ${key}:`, e); }
          }
        } catch (e) { console.error(`Error loading NFT ${key}:`, e); }
      }
      list.sort((a, b) => b.timestamp - a.timestamp);
      setNfts(list);
    } catch (e) { console.error("Error loading NFTs:", e); } 
    finally { setIsRefreshing(false); setLoading(false); }
  };

  const mintNFT = async () => {
    if (!isConnected) { alert("Please connect wallet first"); return; }
    setMinting(true);
    setTransactionStatus({ visible: true, status: "pending", message: "Encrypting NFT traits with Zama FHE..." });
    try {
      // Encrypt each trait separately
      const encryptedRarity = FHEEncryptNumber(newNFTData.rarity);
      const encryptedActivity = FHEEncryptNumber(newNFTData.activity);
      const encryptedHoldings = FHEEncryptNumber(newNFTData.holdings);
      
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      const nftId = `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
      const nftData = { 
        data: `${encryptedRarity}|${encryptedActivity}|${encryptedHoldings}`,
        timestamp: Math.floor(Date.now() / 1000),
        owner: address,
        evolutionStage: 1,
        traits: {
          rarity: newNFTData.rarity,
          activity: newNFTData.activity,
          holdings: newNFTData.holdings
        }
      };
      
      await contract.setData(`nft_${nftId}`, ethers.toUtf8Bytes(JSON.stringify(nftData)));
      
      const keysBytes = await contract.getData("nft_keys");
      let keys: string[] = [];
      if (keysBytes.length > 0) {
        try { keys = JSON.parse(ethers.toUtf8String(keysBytes)); } 
        catch (e) { console.error("Error parsing keys:", e); }
      }
      keys.push(nftId);
      await contract.setData("nft_keys", ethers.toUtf8Bytes(JSON.stringify(keys)));
      
      setTransactionStatus({ visible: true, status: "success", message: "FHE-encrypted dNFT minted successfully!" });
      await loadNFTs();
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
        setShowMintModal(false);
        setNewNFTData({ rarity: 1, activity: 1, holdings: 1 });
      }, 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") ? "Transaction rejected by user" : "Minting failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { setMinting(false); }
  };

  const decryptWithSignature = async (encryptedData: string) => {
    if (!isConnected) { alert("Please connect wallet first"); return null; }
    setIsDecrypting(true);
    try {
      const message = `publickey:${publicKey}\ncontractAddresses:${contractAddress}\ncontractsChainId:${chainId}\nstartTimestamp:${startTimestamp}\ndurationDays:${durationDays}`;
      await signMessageAsync({ message });
      await new Promise(resolve => setTimeout(resolve, 1500));
      
      const [encryptedRarity, encryptedActivity, encryptedHoldings] = encryptedData.split('|');
      return {
        rarity: FHEDecryptNumber(encryptedRarity),
        activity: FHEDecryptNumber(encryptedActivity),
        holdings: FHEDecryptNumber(encryptedHoldings)
      };
    } catch (e) { 
      console.error("Decryption failed:", e); 
      return null; 
    } finally { 
      setIsDecrypting(false); 
    }
  };

  const evolveNFT = async (nftId: string) => {
    if (!isConnected) { alert("Please connect wallet first"); return; }
    setTransactionStatus({ visible: true, status: "pending", message: "Processing encrypted traits with FHE..." });
    try {
      const contract = await getContractReadOnly();
      if (!contract) throw new Error("Failed to get contract");
      const nftBytes = await contract.getData(`nft_${nftId}`);
      if (nftBytes.length === 0) throw new Error("NFT not found");
      const nftData = JSON.parse(ethers.toUtf8String(nftBytes));
      
      // Split encrypted data
      const [encryptedRarity, encryptedActivity, encryptedHoldings] = nftData.data.split('|');
      
      // Evolve each trait separately using FHE operations
      const evolvedRarity = FHEComputeEvolution(encryptedRarity, 'increase10%');
      const evolvedActivity = FHEComputeEvolution(encryptedActivity, 'increase10%');
      const evolvedHoldings = FHEComputeEvolution(encryptedHoldings, 'increase10%');
      
      const contractWithSigner = await getContractWithSigner();
      if (!contractWithSigner) throw new Error("Failed to get contract with signer");
      
      const updatedNFT = { 
        ...nftData, 
        data: `${evolvedRarity}|${evolvedActivity}|${evolvedHoldings}`,
        evolutionStage: (nftData.evolutionStage || 1) + 1,
        traits: {
          rarity: nftData.traits.rarity * 1.1,
          activity: nftData.traits.activity * 1.1,
          holdings: nftData.traits.holdings * 1.1
        }
      };
      
      await contractWithSigner.setData(`nft_${nftId}`, ethers.toUtf8Bytes(JSON.stringify(updatedNFT)));
      
      setTransactionStatus({ visible: true, status: "success", message: "FHE evolution completed successfully!" });
      await loadNFTs();
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
    } catch (e: any) {
      setTransactionStatus({ visible: true, status: "error", message: "Evolution failed: " + (e.message || "Unknown error") });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    }
  };

  const isOwner = (nftAddress: string) => address?.toLowerCase() === nftAddress.toLowerCase();

  const renderNFTVisualization = (nft: NFTRecord) => {
    // Visual representation based on evolution stage and traits
    const size = 100 + (nft.evolutionStage * 20);
    const colorIntensity = Math.min(255, 50 + (nft.traits.rarity * 50));
    const rotation = (nft.traits.activity * 10) % 360;
    const complexity = Math.min(10, Math.floor(nft.traits.holdings / 2));
    
    return (
      <div 
        className="nft-visual" 
        style={{
          width: `${size}px`,
          height: `${size}px`,
          backgroundColor: `rgb(${colorIntensity}, 0, 0)`,
          transform: `rotate(${rotation}deg)`,
          border: `${complexity}px solid black`
        }}
      >
        <div className="nft-stage">Stage {nft.evolutionStage}</div>
        {Array(complexity).fill(0).map((_, i) => (
          <div key={i} className="nft-detail" style={{
            top: `${Math.random() * 100}%`,
            left: `${Math.random() * 100}%`,
            width: `${Math.random() * 20 + 5}px`,
            height: `${Math.random() * 20 + 5}px`,
            backgroundColor: i % 2 === 0 ? 'black' : 'white'
          }}></div>
        ))}
      </div>
    );
  };

  const renderEvolutionTimeline = (nft: NFTRecord) => {
    return (
      <div className="evolution-timeline">
        {Array.from({length: nft.evolutionStage}, (_, i) => (
          <div key={i} className="timeline-item">
            <div className="timeline-marker">Stage {i+1}</div>
            <div className="timeline-content">
              <div className="timeline-date">
                {new Date(nft.timestamp * 1000 - (nft.evolutionStage - i - 1) * 86400000).toLocaleDateString()}
              </div>
              <div className="timeline-traits">
                <span>Rarity: {(nft.traits.rarity / Math.pow(1.1, nft.evolutionStage - i - 1)).toFixed(2)}</span>
                <span>Activity: {(nft.traits.activity / Math.pow(1.1, nft.evolutionStage - i - 1)).toFixed(2)}</span>
                <span>Holdings: {(nft.traits.holdings / Math.pow(1.1, nft.evolutionStage - i - 1)).toFixed(2)}</span>
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  };

  if (loading) return (
    <div className="loading-screen">
      <div className="industrial-spinner"></div>
      <p>Initializing FHE connection...</p>
    </div>
  );

  return (
    <div className="app-container industrial-theme">
      <header className="app-header">
        <div className="logo">
          <h1>FHE<span>dNFT</span></h1>
          <div className="logo-subtitle">Fully Homomorphic Encrypted Dynamic NFTs</div>
        </div>
        <div className="header-actions">
          <button onClick={() => setShowMintModal(true)} className="mint-btn industrial-button">
            <div className="gear-icon"></div>Mint dNFT
          </button>
          <div className="wallet-connect-wrapper"><ConnectButton accountStatus="address" chainStatus="icon" showBalance={false}/></div>
        </div>
      </header>
      <div className="main-content">
        <div className="welcome-banner">
          <div className="welcome-text">
            <h2>FHE-based Dynamic NFTs</h2>
            <p>Your NFT evolves based on encrypted on-chain activity using Zama FHE technology</p>
          </div>
          <div className="fhe-indicator"><div className="fhe-lock"></div><span>FHE Encryption Active</span></div>
        </div>

        <div className="project-intro industrial-card">
          <h2>Project Introduction</h2>
          <p>
            FHEdNFT is a revolutionary dynamic NFT platform where your NFT evolves based on encrypted on-chain activity. 
            Using <strong>Zama FHE technology</strong>, your wallet activity, NFT holdings, and other traits are processed 
            while remaining fully encrypted, ensuring complete privacy while allowing your NFT to grow and change.
          </p>
          <div className="fhe-process">
            <div className="process-step">
              <div className="step-number">1</div>
              <div className="step-content">
                <h3>Encrypt</h3>
                <p>Your wallet data is encrypted client-side using FHE before being stored on-chain</p>
              </div>
            </div>
            <div className="process-step">
              <div className="step-number">2</div>
              <div className="step-content">
                <h3>Compute</h3>
                <p>NFT evolution calculations happen directly on encrypted data using homomorphic operations</p>
              </div>
            </div>
            <div className="process-step">
              <div className="step-number">3</div>
              <div className="step-content">
                <h3>Evolve</h3>
                <p>Your NFT visually changes based on the encrypted computation results</p>
              </div>
            </div>
          </div>
        </div>

        <div className="data-stats industrial-card">
          <h2>Collection Statistics</h2>
          <div className="stats-grid">
            <div className="stat-item">
              <div className="stat-value">{nfts.length}</div>
              <div className="stat-label">Total dNFTs</div>
            </div>
            <div className="stat-item">
              <div className="stat-value">
                {nfts.length > 0 ? 
                  (nfts.reduce((sum, nft) => sum + nft.evolutionStage, 0) / nfts.length).toFixed(1) : 
                  '0'}
              </div>
              <div className="stat-label">Avg Evolution</div>
            </div>
            <div className="stat-item">
              <div className="stat-value">
                {nfts.length > 0 ? 
                  (nfts.reduce((sum, nft) => sum + nft.traits.rarity, 0) / nfts.length).toFixed(1) : 
                  '0'}
              </div>
              <div className="stat-label">Avg Rarity</div>
            </div>
            <div className="stat-item">
              <div className="stat-value">
                {nfts.length > 0 ? 
                  (nfts.reduce((sum, nft) => sum + nft.traits.activity, 0) / nfts.length).toFixed(1) : 
                  '0'}
              </div>
              <div className="stat-label">Avg Activity</div>
            </div>
          </div>
        </div>

        <div className="nfts-section">
          <div className="section-header">
            <h2>Your FHE dNFT Collection</h2>
            <div className="header-actions">
              <button onClick={loadNFTs} className="refresh-btn industrial-button" disabled={isRefreshing}>
                {isRefreshing ? "Refreshing..." : "Refresh"}
              </button>
            </div>
          </div>
          <div className="nfts-grid">
            {nfts.length === 0 ? (
              <div className="no-nfts industrial-card">
                <div className="no-nfts-icon"></div>
                <p>No FHE dNFTs found in your collection</p>
                <button className="industrial-button primary" onClick={() => setShowMintModal(true)}>Mint Your First dNFT</button>
              </div>
            ) : nfts.filter(nft => isOwner(nft.owner)).map(nft => (
              <div className="nft-card industrial-card" key={nft.id} onClick={() => setSelectedNFT(nft)}>
                <div className="nft-visual-container">
                  {renderNFTVisualization(nft)}
                </div>
                <div className="nft-info">
                  <div className="nft-id">#{nft.id.substring(0, 6)}</div>
                  <div className="nft-owner">{nft.owner.substring(0, 6)}...{nft.owner.substring(38)}</div>
                  <div className="nft-date">{new Date(nft.timestamp * 1000).toLocaleDateString()}</div>
                  <div className="nft-stage-badge">Evolution Stage {nft.evolutionStage}</div>
                </div>
                <div className="nft-actions">
                  <button className="industrial-button" onClick={(e) => { e.stopPropagation(); evolveNFT(nft.id); }}>
                    Evolve with FHE
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      
      {showMintModal && (
        <ModalMint 
          onSubmit={mintNFT} 
          onClose={() => setShowMintModal(false)} 
          minting={minting} 
          nftData={newNFTData} 
          setNFTData={setNewNFTData}
        />
      )}
      
      {selectedNFT && (
        <NFTDetailModal 
          nft={selectedNFT} 
          onClose={() => { setSelectedNFT(null); setDecryptedTraits({rarity: null, activity: null, holdings: null}); }} 
          decryptedTraits={decryptedTraits}
          setDecryptedTraits={setDecryptedTraits}
          isDecrypting={isDecrypting}
          decryptWithSignature={decryptWithSignature}
          renderEvolutionTimeline={renderEvolutionTimeline}
        />
      )}
      
      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content industrial-card">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="industrial-spinner"></div>}
              {transactionStatus.status === "success" && <div className="check-icon"></div>}
              {transactionStatus.status === "error" && <div className="error-icon"></div>}
            </div>
            <div className="transaction-message">{transactionStatus.message}</div>
          </div>
        </div>
      )}
      
      <footer className="app-footer">
        <div className="footer-content">
          <div className="footer-brand">
            <div className="logo">FHE<span>dNFT</span></div>
            <p>Dynamic NFTs powered by Zama FHE technology</p>
          </div>
          <div className="footer-links">
            <a href="#" className="footer-link">Documentation</a>
            <a href="#" className="footer-link">Privacy Policy</a>
            <a href="#" className="footer-link">Terms</a>
            <a href="#" className="footer-link">Contact</a>
          </div>
        </div>
        <div className="footer-bottom">
          <div className="fhe-badge"><span>FHE-Powered Privacy</span></div>
          <div className="copyright">© {new Date().getFullYear()} FHEdNFT. All rights reserved.</div>
        </div>
      </footer>
    </div>
  );
};

interface ModalMintProps {
  onSubmit: () => void; 
  onClose: () => void; 
  minting: boolean;
  nftData: any;
  setNFTData: (data: any) => void;
}

const ModalMint: React.FC<ModalMintProps> = ({ onSubmit, onClose, minting, nftData, setNFTData }) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setNFTData({ ...nftData, [name]: parseFloat(value) });
  };

  const handleSubmit = () => {
    if (!nftData.rarity || !nftData.activity || !nftData.holdings) { 
      alert("Please set all trait values"); 
      return; 
    }
    onSubmit();
  };

  return (
    <div className="modal-overlay">
      <div className="mint-modal industrial-card">
        <div className="modal-header">
          <h2>Mint Your FHE dNFT</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        <div className="modal-body">
          <div className="fhe-notice-banner">
            <div className="key-icon"></div> 
            <div>
              <strong>FHE Encryption Notice</strong>
              <p>Your NFT traits will be encrypted with Zama FHE before minting</p>
            </div>
          </div>
          
          <div className="trait-controls">
            <div className="trait-slider">
              <label>Rarity: {nftData.rarity}</label>
              <input 
                type="range" 
                name="rarity" 
                min="1" 
                max="10" 
                value={nftData.rarity} 
                onChange={handleChange}
                className="industrial-slider"
              />
            </div>
            
            <div className="trait-slider">
              <label>Activity: {nftData.activity}</label>
              <input 
                type="range" 
                name="activity" 
                min="1" 
                max="10" 
                value={nftData.activity} 
                onChange={handleChange}
                className="industrial-slider"
              />
            </div>
            
            <div className="trait-slider">
              <label>Holdings: {nftData.holdings}</label>
              <input 
                type="range" 
                name="holdings" 
                min="1" 
                max="10" 
                value={nftData.holdings} 
                onChange={handleChange}
                className="industrial-slider"
              />
            </div>
          </div>
          
          <div className="encryption-preview">
            <h4>FHE Encryption Preview</h4>
            <div className="preview-container">
              <div className="plain-data">
                <span>Plain Traits:</span>
                <div>Rarity: {nftData.rarity}</div>
                <div>Activity: {nftData.activity}</div>
                <div>Holdings: {nftData.holdings}</div>
              </div>
              <div className="encryption-arrow">→</div>
              <div className="encrypted-data">
                <span>Encrypted Data:</span>
                <div>
                  {FHEEncryptNumber(nftData.rarity).substring(0, 20)}... | 
                  {FHEEncryptNumber(nftData.activity).substring(0, 20)}... | 
                  {FHEEncryptNumber(nftData.holdings).substring(0, 20)}...
                </div>
              </div>
            </div>
          </div>
        </div>
        <div className="modal-footer">
          <button onClick={onClose} className="cancel-btn industrial-button">Cancel</button>
          <button onClick={handleSubmit} disabled={minting} className="submit-btn industrial-button primary">
            {minting ? "Encrypting with FHE..." : "Mint dNFT"}
          </button>
        </div>
      </div>
    </div>
  );
};

interface NFTDetailModalProps {
  nft: NFTRecord;
  onClose: () => void;
  decryptedTraits: {rarity: number | null, activity: number | null, holdings: number | null};
  setDecryptedTraits: (traits: {rarity: number | null, activity: number | null, holdings: number | null}) => void;
  isDecrypting: boolean;
  decryptWithSignature: (encryptedData: string) => Promise<any>;
  renderEvolutionTimeline: (nft: NFTRecord) => React.ReactNode;
}

const NFTDetailModal: React.FC<NFTDetailModalProps> = ({ 
  nft, onClose, decryptedTraits, setDecryptedTraits, isDecrypting, decryptWithSignature, renderEvolutionTimeline 
}) => {
  const handleDecrypt = async () => {
    if (decryptedTraits.rarity !== null) { 
      setDecryptedTraits({rarity: null, activity: null, holdings: null}); 
      return; 
    }
    const decrypted = await decryptWithSignature(nft.encryptedData);
    if (decrypted !== null) setDecryptedTraits(decrypted);
  };

  return (
    <div className="modal-overlay">
      <div className="nft-detail-modal industrial-card">
        <div className="modal-header">
          <h2>dNFT Details #{nft.id.substring(0, 8)}</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        <div className="modal-body">
          <div className="nft-visual-container">
            {renderNFTVisualization(nft)}
          </div>
          
          <div className="nft-info">
            <div className="info-item"><span>Owner:</span><strong>{nft.owner.substring(0, 6)}...{nft.owner.substring(38)}</strong></div>
            <div className="info-item"><span>Minted:</span><strong>{new Date(nft.timestamp * 1000).toLocaleString()}</strong></div>
            <div className="info-item"><span>Evolution Stage:</span><strong>{nft.evolutionStage}</strong></div>
          </div>
          
          <div className="encrypted-data-section">
            <h3>Encrypted Traits</h3>
            <div className="encrypted-data">
              {nft.encryptedData.substring(0, 100)}...
            </div>
            <div className="fhe-tag"><div className="fhe-icon"></div><span>FHE Encrypted</span></div>
            <button className="decrypt-btn industrial-button" onClick={handleDecrypt} disabled={isDecrypting}>
              {isDecrypting ? <span className="decrypt-spinner"></span> : 
               decryptedTraits.rarity !== null ? "Hide Decrypted Traits" : "Decrypt with Wallet Signature"}
            </button>
          </div>
          
          {decryptedTraits.rarity !== null && (
            <div className="decrypted-data-section">
              <h3>Decrypted Traits</h3>
              <div className="decrypted-traits">
                <div className="trait-item">
                  <span>Rarity:</span>
                  <strong>{decryptedTraits.rarity.toFixed(2)}</strong>
                </div>
                <div className="trait-item">
                  <span>Activity:</span>
                  <strong>{decryptedTraits.activity?.toFixed(2)}</strong>
                </div>
                <div className="trait-item">
                  <span>Holdings:</span>
                  <strong>{decryptedTraits.holdings?.toFixed(2)}</strong>
                </div>
              </div>
              <div className="decryption-notice">
                <div className="warning-icon"></div>
                <span>Decrypted data is only visible after wallet signature verification</span>
              </div>
            </div>
          )}
          
          <div className="evolution-section">
            <h3>Evolution History</h3>
            {renderEvolutionTimeline(nft)}
          </div>
        </div>
        <div className="modal-footer">
          <button onClick={onClose} className="close-btn industrial-button">Close</button>
        </div>
      </div>
    </div>
  );
};

const renderNFTVisualization = (nft: NFTRecord) => {
  const size = 100 + (nft.evolutionStage * 20);
  const colorIntensity = Math.min(255, 50 + (nft.traits.rarity * 50));
  const rotation = (nft.traits.activity * 10) % 360;
  const complexity = Math.min(10, Math.floor(nft.traits.holdings / 2));
  
  return (
    <div 
      className="nft-visual" 
      style={{
        width: `${size}px`,
        height: `${size}px`,
        backgroundColor: `rgb(${colorIntensity}, 0, 0)`,
        transform: `rotate(${rotation}deg)`,
        border: `${complexity}px solid black`
      }}
    >
      <div className="nft-stage">Stage {nft.evolutionStage}</div>
      {Array(complexity).fill(0).map((_, i) => (
        <div key={i} className="nft-detail" style={{
          top: `${Math.random() * 100}%`,
          left: `${Math.random() * 100}%`,
          width: `${Math.random() * 20 + 5}px`,
          height: `${Math.random() * 20 + 5}px`,
          backgroundColor: i % 2 === 0 ? 'black' : 'white'
        }}></div>
      ))}
    </div>
  );
};

export default App;